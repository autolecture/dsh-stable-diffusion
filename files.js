// The user's files. Everything goes through DSH's filesystem service, so the session's permission mode applies.
import { basename, parse } from 'node:path'
import { ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'

const MAX_IN = 100 << 20

const at = async (ctx, exec) => {
  if (!exec.agent) throw new ToolContextUnavailableError(`${exec.name} needs a conversation with a working folder`)
  return { cwd: await ctx.workingDirectory.ensure(exec.agent, exec.signal), signal: exec.signal }
}

/** @returns the bytes and name of a file named by the model, relative to the working folder. */
export async function read(ctx, exec, path) {
  const target = await ctx.fs.resolve(path, await at(ctx, exec))
  return { name: basename(path), bytes: await ctx.fs.readBytes(target, exec.signal, MAX_IN) }
}

/** Save into the working folder under `name`, or name-2, name-3… when it is taken. @returns the full path. */
export async function save(ctx, exec, name, bytes) {
  const where = await at(ctx, exec), policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session, parent: exec.parent?.token })
  const { name: stem, ext } = parse(basename(name.replaceAll('\\', '/')).replace(/[<>:"|?*\u0000-\u001f]/g, '_'))
  for (let n = 1; ; n++) {
    const target = await ctx.fs.resolve(`${stem}${n > 1 ? `-${n}` : ''}${ext}`, where)
    if (await ctx.fs.stat(target, exec.signal)) continue
    await ctx.fs.writeBytes(target, bytes, { kind: 'createIfAbsent' }, exec.signal, policy)
    return ctx.fs.processPath(target)
  }
}
