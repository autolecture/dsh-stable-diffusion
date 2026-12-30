// Stands in for sd-server: same flags, same answers, a tiny picture. Prompts choose what goes wrong.
import { createServer } from 'node:http'

const flag = name => process.argv[process.argv.indexOf(name) + 1], jobs = {}
let count = 0
console.error('model:', flag('--diffusion-model'))
createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c)
  const send = (body, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
  const path = req.url.replace('/sdcpp/v1', '')
  if (path === '/capabilities') return send({ pid: process.pid })
  if (path === '/img_gen' || path === '/vid_gen') {
    const body = JSON.parse(Buffer.concat(chunks))
    if (body.prompt === 'refuse') return send({ error: 'prompt too long' }, 400)
    if (body.prompt === 'die') { console.error('ggml: out of memory'); process.exit(1) }
    const id = `j${++count}`, result = Buffer.from(JSON.stringify({ path, pid: process.pid, body })).toString('base64')
    jobs[id] = body.prompt === 'wait' ? { status: 'generating' } : body.prompt === 'fail' ? { status: 'failed', error: { code: 'generation_failed', message: 'empty results' } }
      : { status: 'completed', result: path === '/img_gen' ? { images: [{ b64_json: result }] } : { b64_json: result } }
    return send({ id }, 202)
  }
  const [, , id, cancel] = path.split('/')
  if (cancel) { jobs[id].status = 'cancelled'; console.error('cancelled', id) }
  if (path === '/log') return send(jobs)
  send(jobs[id] ?? {}, jobs[id] ? 200 : 404)
}).listen(Number(flag('--listen-port')), flag('--listen-ip'))
