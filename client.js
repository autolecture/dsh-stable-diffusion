// The page half: a card that shows the finished pictures and videos.
// Written by hand in the form DSH loads (window.__ModuleLoader__), so installing needs no build.
window.__ModuleLoader__.load({ id: '@autolecture/dsh-stable-diffusion', factory(require) {
  const { createElement: h, useEffect, useState, useCallback } = require('react')
  const { Button, DisclosureRow, IconCubeOutlineRegular, SettingsForm, SettingsFormModel, SettingsValueField, settingsTextField } = require('@deepseek-ai/dsh-client-ui-primitives/client')
  const PKG = '@autolecture/dsh-stable-diffusion', NS = 'autolecture-stable-diffusion'
  const words = {
    en: { image: 'Picture', video: 'Video', running: 'Making it on this computer', ok: 'Finished', waiting: 'Finished without a file', error: 'Did not work', stopped: 'Stopped', open: 'Open', noPreview: 'No preview; open the file to see it',
      unavailable: 'The plugin is off, so it cannot be set up now.', readOnly: 'Settings are read-only here.', saveFailed: 'DSH did not accept this value.', save: 'Save', saving: 'Saving…', overridden: 'Changed', reset: 'Back to default',
      folder: 'Folder for the models', folderHint: 'Up to 16 GB. Empty: inside the DSH folder. Files already downloaded are not moved.' },
    zh: { image: '出图', video: '出视频', running: '正在这台电脑上做', ok: '做好了', waiting: '结束了，但没有文件', error: '没做成', stopped: '已停止', open: '打开', noPreview: '这里放不了，请打开文件看',
      unavailable: '插件没有打开，现在不能设置。', readOnly: '这里的设置只能看，不能改。', saveFailed: 'DSH 没有接受这个值。', save: '保存', saving: '正在保存…', overridden: '已改过', reset: '恢复默认',
      folder: '放模型的文件夹', folderHint: '最多约 16 GB。不填就放在 DSH 自己的文件夹里。已经下载的文件不会跟着搬。' },
  }

  // ↓ the same in autolecture/dsh-comfyui: change both
  /** One saved file. DSH hands over the bytes, so this also works on a page opened from another computer. */
  function Made({ file, sessionId, readBytes, openFile, t }) {
    const [url, setUrl] = useState('')
    const [failed, setFailed] = useState(file.kind === 'other')
    useEffect(() => {
      if (file.kind === 'other') return
      const stop = new AbortController()
      let made
      readBytes(sessionId, { path: file.path }, {}, stop.signal).then((read) => {
        if (stop.signal.aborted) return
        if (!read.ok) return setFailed(true)
        const type = { webm: 'video/webm', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime' }[file.path.split('.').pop().toLowerCase()]
        setUrl(made = URL.createObjectURL(new Blob([read.value.data], type ? { type } : {})))
      }, () => { if (!stop.signal.aborted) setFailed(true) })
      return () => { stop.abort(); if (made) URL.revokeObjectURL(made) }
    }, [file.path, sessionId])
    const name = file.path.split(/[\\/]/).pop(), box = { display: 'block', maxWidth: '100%', maxHeight: 420, borderRadius: 8 }, broken = () => setFailed(true)
    return h('figure', { style: { margin: '8px 0' } },
      failed ? h('div', null, t('noPreview'))
        : !url ? h('div', { style: { height: 120 } })
          : file.kind === 'image' ? h('img', { src: url, alt: name, style: box, onError: broken })
            : h(file.kind, { src: url, controls: true, preload: 'metadata', 'aria-label': name, style: box, onError: broken }),
      h('figcaption', { style: { display: 'flex', gap: 8, alignItems: 'center', opacity: 0.8, fontSize: 12, marginTop: 4 } }, name,
        openFile && h(Button, { size: 'sm', onClick: () => openFile(file.path) }, t('open'))))
  }

  const card = title => function Card({ phase, block, openFile, sessionId, readBytes, t }) {
    const [open, setOpen] = useState(false)
    const toggle = useCallback(() => setOpen(v => !v), [])
    const settled = phase !== 'preparing' && 'kind' in block, files = settled ? block.meta?.files ?? [] : []
    const said = settled ? block.content.filter(c => c.type === 'text').map(c => c.text).join('\n') : ''
    const state = !settled ? 'running' : block.error?.code === 'interrupted' ? 'stopped' : block.isError ? 'error' : files.length ? 'ok' : 'waiting'
    return h('div', { 'data-tool': title, 'data-state': state },
      h(DisclosureRow, { title: t(title), icon: h(IconCubeOutlineRegular, { size: 14 }), running: !settled, open: open && !!said, expandable: !!said, expandOnRowClick: true, keepContentWhenOpen: true, onToggle: toggle, collapsedContent: h('span', null, t(state)) },
        h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 } }, said)),
      files.map(file => h(Made, { key: file.path, file, sessionId, readBytes, openFile, t })))
  }

  /** DSH folds the tool cards of a finished turn away, so its files are shown once more under the answer. */
  function results(ctx, readBytes) {
    ctx.uiConversation.events.register({
      kind: NS,
      match: event => event.type === 'turn/start' ? { id: String(event.data.turn), role: 'start' }
        : event.type === 'tool/result' && event.data.meta?.from === NS ? { id: String(event.data.turn), role: 'update' } : null,
      start: (_context, { event }) => ({ turn: event.data.turn, files: [] }),
      update: ({ state }, { event }) => ({ ...state, files: [...state.files, ...event.data.meta.files] }),
      buildLocationData: ({ state }, scope, previous) => scope !== 'turn' || !state ? null
        : previous?.value === state.files ? previous : { kind: 'turn', turn: state.turn, key: NS, value: state.files },
    })
    const Tail = ({ turn, ...rest }) => [...new Map((turn.data.get(NS) ?? []).map(file => [file.path, file])).values()].map(file => h(Made, { key: file.path, file, ...rest }))
    ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({ name: 'conversation.chat.turnTail', id: NS, locale: NS, inject: () => ({ readBytes }) }, Tail))
  }

  /** The settings on the plugin's page: text fields, made of DSH's own form parts. `Below` gets the form's state. */
  function settings(ctx, names, Below = () => null) {
    const form = new SettingsFormModel(ctx.configForms.get(NS), names.map(name => settingsTextField(name))), act = form.actions()
    const state = form.bind(() => ({ ...form.shell(), fields: names.map(name => form.field(name)) }))
    ctx.effect(() => () => form.dispose(), `${NS}: settings form`)
    function Page({ t, useForm }) {
      const now = useForm(s => s)
      const labels = Object.fromEntries(['unavailable', 'readOnly', 'saveFailed', 'save', 'saving'].map(k => [k, t(k)]))
      return h('div', null,
        h(SettingsForm, { flushStart: true, labels, state: now, onSave: act.save, onDiscard: act.discard },
          names.map((name, i) => h(SettingsValueField, { key: name, id: `${NS}-${name}`, label: t(name), hint: t(`${name}Hint`), overriddenLabel: t('overridden'), resetLabel: t('reset'), invalidLabel: '', disabled: !now.writable, ...now.fields[i], onEdit: v => act.edit(name, v), onReset: () => act.resetField(name) }))),
        h(Below, { t, state: now }))
    }
    ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config', key: PKG, locale: NS, inject: () => ({ hooks: { form: state } }) }, Page))
  }
  // ↑

  return {
    inject: ['slots', 'locale', 'configForms', 'uiConversation', 'remote', 'remote:workspaceFiles'],
    apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, words), 'autolecture-stable-diffusion: words')
      const readBytes = (...args) => ctx.remote.workspaceFiles.readBytes(...args)
      for (const [key, title] of [['sd_image', 'image'], ['sd_video', 'video']]) {
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key, locale: NS, inject: () => ({ readBytes }) }, card(title)))
      }
      results(ctx, readBytes)
      settings(ctx, ['folder'])
    },
  }
} })
