// DSH tools that make pictures and short videos on the user's own computer with stable-diffusion.cpp. See README.md.
import { join } from 'node:path'
import { dshPath } from '@deepseek-ai/dsh-home-paths'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'
import { Engine } from './engine.js'
import { read, save } from './files.js'
import { engineFolder, gb, install, missing, modelArgs, SdError, variant } from './install.js'

export const name = 'autolecture-stable-diffusion'
export const inject = ['tools', 'fs', 'workingDirectory', 'subprocess', 'jobs']
export const Config = z.object({
  folder: z.string().default('').volatile().description('Folder for the engine and the models, up to 16 GB. Empty: inside the DSH folder. 放模型的文件夹，最多约 16 GB；不填就放在 DSH 自己的文件夹里。'),
  mirrors: z.dict(z.string().pattern(/^https?:\/\//)).default({}).description('Other places to download from: { "<start of an address in downloads.json>": "<what to put there instead>" }. Every file is still checked against its sha256. 换下载地址：左边是 downloads.json 里地址的开头，右边是换成什么；文件照样核对 sha256。'),
})

const USES = ['image', 'video']
const plain = { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] }
const withFiles = { ...plain, presentationMeta: (_args, value) => ({ from: name, files: value.files }) }
const seedOf = seed => seed ?? Math.floor(Math.random() * 2 ** 31)

/** A side in pixels, moved to the nearest size the model can make. */
function side(name, value, step, max) {
  if (!(value >= 256 && value <= max)) throw new ToolArgsError([`${name} must be from 256 to ${max}`])
  return Math.round(value / step) * step
}

export function apply(ctx, config) {
  const folder = () => config.folder.get().trim() || dshPath('data', 'stable-diffusion')
  let download // the running download: { use, id, progress }

  const source = (url) => {
    const [from, to] = Object.entries(config.mirrors).find(([start]) => url.startsWith(start)) ?? ['', '']
    return to + url.slice(from.length)
  }

  const engine = new Engine((use, port) => ctx.subprocess.spawn({
    argv: [join(engineFolder(folder(), variant()), process.platform === 'win32' ? 'sd-server.exe' : 'sd-server'),
      '--listen-ip', '127.0.0.1', '--listen-port', String(port), ...modelArgs(folder(), use), '--offload-to-cpu', '--flash-attn', 'off,diffusion=on', '--cfg-scale', '1'],
    cwd: engineFolder(folder(), variant()),
    stdio: { stdin: 'ignore', stdout: { maxBytes: 16384 }, stderr: { maxBytes: 16384 } },
    graceMs: 2000,
  }))
  ctx.effect(() => () => engine.stop(), 'autolecture-stable-diffusion: engine')

  async function ready(use) {
    if ((await missing(folder(), use, variant())).length) throw new SdError(`The models for making ${use === 'image' ? 'pictures' : 'videos'} are not on this computer yet. Call sd_setup with for: "${use}".`, 'SD_NOT_INSTALLED')
  }

  const unpack = async (zip, to) => {
    // tar on Windows 10+ and on macOS is bsdtar, which reads zip files.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar'
    const child = ctx.subprocess.spawn({ argv: [tar, '-xf', zip, '-C', to], cwd: to, stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } }, graceMs: 2000 })
    const { exitCode } = await child.done
    if (exitCode !== 0) throw new SdError(`Could not unpack ${zip}: ${child.collected.stderr.readFrom(0).text.trim()}`, 'SD_DOWNLOAD_FAILED')
  }

  /** Whether DSH shows the user a card for our question. With full access it refuses such questions unseen, and the assistant has to ask. */
  const cards = (agent) => {
    const approval = ctx.get('approval')
    return !!approval && !!agent && (approval.overrideOf(agent.session) ?? approval.config.policy ?? 'ask') !== 'never'
  }

  ctx.tools.register(defineTool({
    name: 'sd_setup',
    description: 'Get this computer ready for sd_image or sd_video. Without `agreed` it only reports what is missing: download size, licences and folder. The download is several gigabytes and needs the user\'s consent; the answer says how to ask. It then runs in the background and you are told when it ends.',
    parameters: {
      for: { type: 'string', enum: USES, required: true, description: 'image: sd_image. video: sd_video.' },
      agreed: { type: 'boolean', description: 'Start the download that a call without it reported.' },
    },
    output: plain,
    async execute({ for: use, agreed }, exec) {
      const where = folder(), kind = variant(), parts = (await missing(where, use, kind)).map(p => ({ ...p, url: source(p.url) }))
      if (!parts.length) return { ready: true, folder: where }
      if (download) return { ready: false, downloading: download.use, job: download.id, progress: download.progress }
      const bytes = parts.reduce((n, p) => n + p.bytes, 0)
      if (!agreed) {
        return { ready: false, download_gb: gb(bytes), folder: where, needs: parts.map(p => ({ what: p.name, gb: gb(p.bytes), license: p.license, from: new URL(p.url).host })),
          next: cards(exec.agent) ? 'Tell the user the size and the folder in one sentence and call again with agreed: true; DSH then asks them to allow it.' : 'Ask the user whether to download this. Call again with agreed: true only after they said yes.' }
      }
      const stop = new AbortController(), mine = download = { use, progress: 'starting' }
      try {
        mine.id = ctx.jobs.start({
          kind: 'sd-setup', label: `Download the models for ${use === 'image' ? 'pictures' : 'videos'} (${gb(bytes)} GB)`, owner: exec.agent?.id, toolCall: { callId: exec.callId, rootCallId: exec.rootCallId },
          run: job => ({
            cancel: () => stop.abort(),
            done: install({ folder: where, build: kind, parts, signal: stop.signal, unpack, say: (line) => { mine.progress = line; job.updateProgress(line) } })
              .then(() => ({ status: 'completed', detail: 'ready', result: `Ready: ${use === 'image' ? 'sd_image' : 'sd_video'} can be used now.` }),
                error => stop.signal.aborted ? { status: 'killed', detail: 'stopped; what has arrived is kept' } : { status: 'failed', detail: error.message, result: error.message })
              .finally(() => { download = undefined }),
          }),
        })
      } catch (error) { download = undefined; throw error }
      return { ready: false, downloading: use, job: mine.id, download_gb: gb(bytes), note: 'You are told when it is finished. Do not wait for it in this turn.' }
    },
  }))
  ctx.on('tools/pre-execute', async (exec, next) => {
    const { for: use, agreed } = exec.arguments ?? {}
    if (exec.name !== 'sd_setup' || !agreed || !USES.includes(use) || !cards(exec.agent)) return next()
    const parts = await missing(folder(), use, variant()), size = gb(parts.reduce((n, p) => n + p.bytes, 0))
    if (!parts.length || download) return next()
    return { kind: 'ask', reason: `download ${size} GB of models to ${folder()}`, displayReason: { en: `Download ${size} GB of models to ${folder()}`, zh: `下载 ${size} GB 的模型，放到 ${folder()}` } }
  })

  const what = 'Describe only what should be seen, in English, in full sentences: subject, setting, light, style. The model draws every thing that is named, so never write what should be absent.'
  ctx.tools.register(defineTool({
    name: 'sd_image',
    description: 'Make a picture on the user\'s own computer, or change existing pictures by giving them as `references`. The picture is saved into the working folder and shown to the user. Takes from several seconds to a few minutes. Needs sd_setup once.',
    parameters: {
      prompt: { type: 'string', required: true, description: `${what} With references, say what to change and what stays, calling them "image 1", "image 2".` },
      references: { type: 'array', items: { type: 'string' }, description: 'Up to 4 picture files (PNG or JPEG).' },
      width: { type: 'integer', description: 'Pixels, 256 to 2048, 1024 by default. When changing a picture, use its shape.' },
      height: { type: 'integer', description: 'Pixels, 256 to 2048, 1024 by default.' },
      seed: { type: 'integer', description: 'The same seed with the same request gives the same picture. Random by default.' },
    },
    output: withFiles,
    async execute({ prompt, references = [], width = 1024, height = 1024, seed }, exec) {
      const w = side('width', width, 16, 2048), h = side('height', height, 16, 2048), s = seedOf(seed)
      if (references.length > 4) throw new ToolArgsError(['references: at most 4'])
      await ready('image')
      const pictures = await Promise.all(references.map(async path => (await read(ctx, exec, path)).bytes))
      const png = await engine.make('image', {
        prompt, width: w, height: h, seed: s, embed_image_metadata: false, output_format: 'png',
        sample_params: { sample_method: 'euler', scheduler: 'flux2', sample_steps: 4, guidance: { txt_cfg: 1 } },
        ...pictures.length ? { ref_images: pictures.map(b => Buffer.from(b).toString('base64')) } : {},
      }, exec.signal)
      return { files: [{ path: await save(ctx, exec, `sd-image-${s}.png`, png), kind: 'image' }], width: w, height: h, seed: s }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'sd_video',
    description: 'Turn a picture into a short silent video on the user\'s own computer; the picture is its first frame. The video is saved into the working folder and shown to the user. Takes several minutes. Needs sd_setup once.',
    parameters: {
      prompt: { type: 'string', required: true, description: `${what} Say what moves, how, and what the camera does.` },
      image: { type: 'string', required: true, description: 'The picture to start from (PNG or JPEG).' },
      width: { type: 'integer', description: 'Pixels, 256 to 1280, 832 by default. Use the shape of the picture.' },
      height: { type: 'integer', description: 'Pixels, 256 to 1280, 480 by default.' },
      seconds: { type: 'number', description: '1 to 5, 3 by default.' },
      seed: { type: 'integer', description: 'Random by default.' },
    },
    output: withFiles,
    async execute({ prompt, image, width = 832, height = 480, seconds = 3, seed }, exec) {
      const w = side('width', width, 32, 1280), h = side('height', height, 32, 1280), s = seedOf(seed), fps = 24
      if (!(seconds >= 1 && seconds <= 5)) throw new ToolArgsError(['seconds must be from 1 to 5'])
      await ready('video')
      const { bytes } = await read(ctx, exec, image)
      const webm = await engine.make('video', {
        prompt, width: w, height: h, seed: s, embed_image_metadata: false, output_format: 'webm', fps,
        video_frames: Math.round(seconds * fps / 4) * 4 + 1, init_image: Buffer.from(bytes).toString('base64'),
        sample_params: { sample_method: 'lcm', sample_steps: 3, custom_sigmas: [1, 0.757, 0.522, 0], guidance: { txt_cfg: 1 } },
      }, exec.signal)
      return { files: [{ path: await save(ctx, exec, `sd-video-${s}.webm`, webm), kind: 'video' }], width: w, height: h, seconds, seed: s }
    },
  }))
}
