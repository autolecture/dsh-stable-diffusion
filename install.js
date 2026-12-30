// What has to be on the disk, and getting it there: pinned versions, resumable downloads, sha256 before use.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { HarnessError } from '@deepseek-ai/dsh-error'
import downloads from './downloads.json' with { type: 'json' }

/** `code` is SD_NOT_INSTALLED, SD_UNSUPPORTED, SD_NO_SPACE, SD_DOWNLOAD_FAILED, SD_ENGINE_FAILED or SD_GENERATION_FAILED. */
export class SdError extends HarnessError {
  constructor(message, code, options) { super(message, code, options); this.name = 'SdError' }
}

export const gb = bytes => Math.max(0.1, +(bytes / 1e9).toFixed(1))
const size = path => stat(path).then(s => s.size, () => 0)

/** Which build of the engine fits this computer. */
export function variant({ platform, arch, env } = process) {
  if (platform === 'darwin' && arch === 'arm64') return 'metal'
  if (platform === 'win32' && arch === 'x64') return existsSync(join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'nvidia-smi.exe')) ? 'cuda' : 'vulkan'
  throw new SdError('This plugin runs on Windows (x64) and on Macs with an Apple chip. Tell the user it cannot run on this computer.', 'SD_UNSUPPORTED')
}

export const engineFolder = (folder, build, list = downloads) => join(folder, `engine-${list.engine.version}-${build}`)
export const modelArgs = (folder, use, list = downloads) => list[use].flatMap(m => [m.flag, join(folder, 'models', m.file)])

/** What is still to be downloaded before pictures ('image') or videos ('video') can be made. A finished file has its full size: it is renamed into place only after its sha256 was right. */
export async function missing(folder, use, build, list = downloads) {
  const models = await Promise.all(list[use].map(async m => await size(join(folder, 'models', m.file)) === m.bytes ? [] : [{ ...m, to: join(folder, 'models', m.file) }]))
  const engine = existsSync(engineFolder(folder, build, list)) ? [] : list.engine[build].map(p => ({ ...p, name: `stable-diffusion.cpp (${build})`, license: list.engine.license, zip: true, to: join(folder, 'downloads', p.file) }))
  return [...engine, ...models.flat()]
}

/** `part.backup` is the same file at another address, for the day the first one is gone. They take turns, and the second goes on where the first stopped. */
async function get(part, signal, got) {
  await mkdir(join(part.to, '..'), { recursive: true })
  if (await size(part.to) === part.bytes) return
  const tmp = `${part.to}.part`
  for (let failed = 0, have; (have = await size(tmp)) < part.bytes;) {
    got(have)
    let now = have
    const url = failed % 2 && part.backup ? part.backup : part.url
    try {
      const res = await fetch(url, { headers: have ? { range: `bytes=${have}-` } : {}, signal })
      if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
      if (res.status !== 206) now = 0 // it sends the whole file again
      await pipeline(Readable.fromWeb(res.body), new Transform({ transform(chunk, _e, done) { got(now += chunk.length); done(null, chunk) } }), createWriteStream(tmp, { flags: res.status === 206 ? 'a' : 'w' }), { signal })
    } catch (error) {
      signal.throwIfAborted()
      failed = now > have ? 1 : failed + 1 // a dropped line that got further is not a reason to give up
      if (failed > 5) throw new SdError(`Could not download ${part.file} from ${new URL(part.url).host}. What has arrived is kept. Tell the user to check that this site opens on their network, then run sd_setup again to continue.`, 'SD_DOWNLOAD_FAILED', { cause: error })
      await sleep(1000 * failed, undefined, { signal })
    }
  }
  const hash = createHash('sha256')
  await pipeline(createReadStream(tmp), hash, { signal })
  if (hash.digest('hex') !== part.sha256) {
    await rm(tmp)
    throw new SdError(`${part.file} arrived damaged or changed (its sha256 is wrong), so it was deleted. Run sd_setup again.`, 'SD_DOWNLOAD_FAILED')
  }
  await rename(tmp, part.to)
}

/** Download `parts` side by side and unpack the engine. @param unpack - (zip, folder) => Promise */
export async function install({ folder, build, parts, signal, unpack, say, list = downloads }) {
  const total = parts.reduce((n, p) => n + p.bytes, 0), have = parts.map(() => 0), stop = new AbortController()
  await mkdir(folder, { recursive: true })
  const { bavail, bsize } = await statfs(folder), space = 2e9 // the engine is up to 1.4 GB unpacked
  if (bavail * bsize < total + space) throw new SdError(`Not enough room in ${folder}: ${gb(total + space)} GB needed, ${gb(bavail * bsize)} GB free. Tell the user to free some, or to choose another folder in Plugins > Stable Diffusion by AutoLecture.`, 'SD_NO_SPACE')
  const all = AbortSignal.any([signal, stop.signal]), report = () => say(`${gb(have.reduce((a, b) => a + b, 0))} of ${gb(total)} GB`)
  const running = parts.map((p, i) => get(p, all, (n) => { have[i] = n; report() }))
  try { await Promise.all(running) } catch (error) { stop.abort(); await Promise.allSettled(running); throw error }
  const zips = parts.filter(p => p.zip)
  if (zips.length) {
    say('unpacking')
    const to = engineFolder(folder, build, list), fresh = `${to}.new`
    await rm(fresh, { recursive: true, force: true }); await mkdir(fresh, { recursive: true })
    for (const p of zips) await unpack(p.to, fresh)
    for (let n = 0; ; n++) { // Windows refuses for a moment while the virus scanner reads the new programs
      try { await rename(fresh, to); break } catch (error) { if (n === 20) throw error; await sleep(500, undefined, { signal }) }
    }
    for (const p of zips) await rm(p.to)
  }
}
