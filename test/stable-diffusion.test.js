import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import pinned from '../downloads.json' with { type: 'json' }
import * as plugin from '../index.js'
import { engineFolder, missing, variant } from '../install.js'

const here = (() => { try { return variant() } catch { return '' } })(), BUILD = here || 'vulkan', FAKE = fileURLToPath(new URL('./fake-server.js', import.meta.url)), real = structuredClone(pinned)

/** Swap the pinned gigabytes for a few bytes each, served from here. The plugin reads the same object. */
async function fakeDownloads(t, { cut = false, spoil = '' } = {}) {
  const files = {}, asked = []
  const server = createServer((req, res) => {
    const name = req.url.slice(1), from = Number(/bytes=(\d+)-/.exec(req.headers.range)?.[1] ?? 0), data = files[name]
    asked.push(`${name}@${from}`)
    if (!data) { res.writeHead(404); return res.end() }
    res.writeHead(from ? 206 : 200, { 'content-length': data.length - from })
    if (cut && !from) { res.write(data.subarray(0, 10)); setTimeout(() => res.destroy(), 20); return } // the line drops
    res.end(data.subarray(from))
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  for (const part of [...pinned.engine[BUILD], ...pinned.image, ...pinned.video]) {
    const data = files[part.file] = Buffer.from(`the bytes of ${part.file}`)
    Object.assign(part, { bytes: data.length, sha256: part.file === spoil ? 'x' : createHash('sha256').update(data).digest('hex'), url: `http://127.0.0.1:${server.address().port}/${part.file}` })
  }
  t.after(() => { Object.assign(pinned, structuredClone(real)); server.closeAllConnections(); server.close() })
  return { files, asked }
}

/** The plugin with the DSH services it asks for; `tar` and `sd-server` are played by Node. */
async function start(t, { policy = 'ask', installed = false, mirrors = {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sd-')), work = join(root, 'work'), folder = join(root, 'models here'), tools = {}, offs = [], jobs = [], children = []
  await mkdir(work)
  let guard
  if (installed) {
    await mkdir(join(folder, 'models'), { recursive: true }); await mkdir(engineFolder(folder, BUILD))
    for (const m of [...pinned.image, ...pinned.video]) await writeFile(join(folder, 'models', m.file), `the bytes of ${m.file}`)
  }
  const ctx = {
    tools: { register: tool => { tools[tool.name] = tool } },
    effect: (run) => { offs.push(run()) },
    on: (name, run) => { assert.equal(name, 'tools/pre-execute'); guard = run },
    get: name => name === 'approval' ? { overrideOf: () => undefined, config: { policy } } : undefined,
    jobs: { start: (spec) => { const job = { spec, lines: [] }; jobs.push(job); job.hooks = spec.run({ updateProgress: line => job.lines.push(line) }); return `sd-setup-${jobs.length}` } },
    subprocess: {
      spawn: ({ argv: [program, ...args], cwd }) => {
        const unpacks = /tar(\.exe)?$/.test(program), said = { stdout: '', stderr: '' }
        const child = unpacks ? spawn(process.execPath, ['-e', 'require("fs").copyFileSync(process.argv[1], require("path").join(process.argv[2], "sd-server"))', args[1], args[3]]) : spawn(process.execPath, [FAKE, ...args], { cwd })
        for (const s of ['stdout', 'stderr']) child[s].on('data', (d) => { said[s] += d })
        const done = new Promise((ok, no) => child.on('error', no).on('close', exitCode => ok({ exitCode })))
        const handle = { args, said, done, terminate: () => child.kill(), collected: { stdout: { readFrom: () => ({ text: said.stdout }) }, stderr: { readFrom: () => ({ text: said.stderr }) } } }
        if (!unpacks) children.push(handle)
        return handle
      },
    },
    workingDirectory: { ensure: async () => work },
    fs: {
      resolve: async (path, { cwd }) => isAbsolute(path) ? path : join(cwd, path),
      stat: path => stat(path).catch(() => undefined),
      readBytes: path => readFile(path),
      writeBytes: (path, data) => writeFile(path, data, { flag: 'wx' }),
      processPath: path => path,
    },
  }
  plugin.apply(ctx, { folder: { get: () => folder }, mirrors })
  t.after(async () => { for (const off of offs) await off?.(); await rm(root, { recursive: true, maxRetries: 5 }) })
  const agent = { id: 'a', session: {} }
  return { tools, work, folder, jobs, children, guard: args => guard({ name: 'sd_setup', arguments: args, agent }, () => 'next'),
    run: (name, args, signal = new AbortController().signal) => tools[name].execute(args, { name, signal, agent, callId: 'c', rootCallId: 'c' }),
    made: async result => JSON.parse(await readFile(result.files[0].path)) }
}
const supported = { skip: !here && 'this computer has no engine build' }

test('the pinned downloads are complete and openly licensed', () => {
  for (const part of [...real.engine.cuda, ...real.engine.vulkan, ...real.engine.metal, ...real.image, ...real.video]) {
    assert.match(part.sha256, /^[0-9a-f]{64}$/); assert.ok(part.bytes > 1e7 && part.url.startsWith('https://') && part.url.endsWith(part.file)); assert.doesNotMatch(part.url, /\/(main|master|latest)\//)
  }
  for (const model of [...real.image, ...real.video]) assert.match(model.license, /^(Apache-2\.0|MIT)$/)
  assert.throws(() => variant({ platform: 'linux', arch: 'x64', env: {} }), { code: 'SD_UNSUPPORTED' })
  assert.equal(variant({ platform: 'darwin', arch: 'arm64', env: {} }), 'metal')
})

test('says the size first, downloads only after a yes, goes on after a dropped line', supported, async (t) => {
  const { files, asked } = await fakeDownloads(t, { cut: true }), { run, guard, jobs, folder } = await start(t)
  const quote = await run('sd_setup', { for: 'image' })
  assert.deepEqual([quote.ready, quote.needs.length, quote.folder, asked.length], [false, 3 + pinned.engine[BUILD].length, folder, 0])
  await assert.rejects(run('sd_image', { prompt: 'a cat' }), { code: 'SD_NOT_INSTALLED' })
  assert.equal(await guard({ for: 'image' }), 'next')
  assert.equal((await guard({ for: 'image', agreed: true })).kind, 'ask')
  const started = await run('sd_setup', { for: 'image', agreed: true })
  assert.equal(started.job, 'sd-setup-1')
  assert.equal((await run('sd_setup', { for: 'video', agreed: true })).downloading, 'image', 'one download at a time')
  assert.equal((await jobs[0].hooks.done).status, 'completed')
  for (const m of pinned.image) assert.deepEqual(await readFile(join(folder, 'models', m.file)), files[m.file])
  assert.ok(asked.includes(`${pinned.image[0].file}@10`), 'continues where it stopped')
  assert.ok(existsSync(join(engineFolder(folder, BUILD), 'sd-server')))
  assert.deepEqual(await readdir(join(folder, 'downloads')), [])
  assert.equal((await run('sd_setup', { for: 'image' })).ready, true)
  assert.equal((await missing(folder, 'video', BUILD)).length, 3, 'the video models are a separate download')
})

test('with full access DSH shows no card, so the assistant is told to ask', supported, async (t) => {
  await fakeDownloads(t); const { run, guard } = await start(t, { policy: 'never' })
  assert.match((await run('sd_setup', { for: 'video' })).next, /only after they said yes/)
  assert.equal(await guard({ for: 'video', agreed: true }), 'next')
})

test('downloads from another place when the configuration says so', supported, async (t) => {
  const { asked } = await fakeDownloads(t), here = new URL(pinned.image[0].url).origin
  for (const part of [...pinned.engine[BUILD], ...pinned.image]) part.url = `https://far.invalid/x/${part.file}`
  const { run, jobs } = await start(t, { mirrors: { 'https://other.invalid/': 'https://wrong.invalid/', 'https://far.invalid/x/': `${here}/` } })
  assert.equal((await run('sd_setup', { for: 'image' })).needs[0].from, new URL(here).host)
  await run('sd_setup', { for: 'image', agreed: true })
  assert.equal((await jobs[0].hooks.done).status, 'completed'); assert.equal(asked.length, 3 + pinned.engine[BUILD].length)
  assert.throws(() => plugin.Config({ mirrors: { 'https://a/': 'hf-mirror.com' } }), /mirrors|expected/i)
})

test('a file that is gone is taken from its backup address', supported, async (t) => {
  const { asked } = await fakeDownloads(t), { run, jobs } = await start(t), part = pinned.image[0]
  part.backup = part.url; part.url = part.url.replace(part.file, 'gone')
  await run('sd_setup', { for: 'image', agreed: true })
  assert.equal((await jobs[0].hooks.done).status, 'completed'); assert.ok(asked.includes('gone@0') && asked.includes(`${part.file}@0`))
})

test('a file with the wrong sha256 is thrown away', supported, async (t) => {
  await fakeDownloads(t, { spoil: pinned.image[1].file }); const { run, jobs, folder } = await start(t)
  await run('sd_setup', { for: 'image', agreed: true })
  const end = await jobs[0].hooks.done
  assert.equal(end.status, 'failed'); assert.match(end.detail, /sha256/)
  assert.ok(!(await readdir(join(folder, 'models'))).some(f => f.startsWith(pinned.image[1].file)))
})

test('makes pictures and videos with one server at a time', supported, async (t) => {
  await fakeDownloads(t); const { run, made, work, children } = await start(t, { installed: true })
  await writeFile(join(work, 'cat.png'), 'cat')
  const [a, b] = await Promise.all([run('sd_image', { prompt: 'a cat', width: 1000, seed: 5 }), run('sd_image', { prompt: 'image 1 in snow', references: ['cat.png'], seed: 5 })])
  const one = await made(a), two = await made(b)
  assert.deepEqual([one.path, one.body.width, one.body.height, one.body.sample_params.sample_steps, one.body.ref_images], ['/img_gen', 1008, 1024, 4, undefined])
  assert.deepEqual(two.body.ref_images, [Buffer.from('cat').toString('base64')])
  assert.equal(one.pid, two.pid, 'the server is kept for the next picture')
  assert.notEqual(a.files[0].path, b.files[0].path)
  const video = await run('sd_video', { prompt: 'the cat walks', image: 'cat.png', seconds: 2 }), v = await made(video)
  assert.deepEqual([v.path, v.body.video_frames, v.body.fps, v.body.output_format, video.files[0].kind], ['/vid_gen', 49, 24, 'webm', 'video'])
  assert.equal(children.length, 2)
  await children[0].done // ended before the second one started
  await assert.rejects(run('sd_image', { prompt: 'x', width: 9000 }), { code: 'INVALID_ARGS' })
})

test('reports what went wrong, stops when asked, and recovers', supported, async (t) => {
  await fakeDownloads(t); const { run, children } = await start(t, { installed: true }), stop = new AbortController()
  await assert.rejects(run('sd_image', { prompt: 'refuse' }), { code: 'SD_GENERATION_FAILED', message: /prompt too long/ })
  await assert.rejects(run('sd_image', { prompt: 'fail' }), { code: 'SD_GENERATION_FAILED', message: /empty results/ })
  setTimeout(() => stop.abort(), 400)
  await assert.rejects(run('sd_image', { prompt: 'wait' }, stop.signal), { name: 'AbortError' })
  assert.match(children[0].said.stderr, /cancelled j2/)
  await assert.rejects(run('sd_image', { prompt: 'die' }), { code: 'SD_ENGINE_FAILED', message: /ran out of memory/ })
  assert.equal((await run('sd_image', { prompt: 'a cat' })).files.length, 1, 'the next call starts a new server')
})
