import { useState } from 'react'
import { Copy } from 'lucide-react'
import { decodeFilterShareCode } from '@/engine/filterShareCode'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'
import { Button, Field, Switch, TextArea, TextInput } from '../shared/ui'
import { ConfirmDialog } from '../shared/Dialog'

export function SchemeDialogs() {
  const l = useFilterLabel()
  const dialog = useLiveFilterStore((state) => state.dialog)
  const setDialog = useLiveFilterStore((state) => state.setDialog)
  const dialogValue = useLiveFilterStore((state) => state.dialogValue)
  const dialogName = useLiveFilterStore((state) => state.dialogName)
  const removeFile = useLiveFilterStore((state) => state.removeFile)
  const error = useLiveFilterStore((state) => state.error)
  const busy = useLiveFilterStore((state) => state.busy)
  const store = useLiveFilterStore()
  const [localError, setLocalError] = useState('')

  const plan = dialog && 'planId' in dialog ? useLiveFilterStore.getState().state?.library.plans.find((row) => row.id === dialog.planId) : undefined
  const close = () => { setDialog(undefined); setLocalError('') }

  const submitImport = () => {
    setLocalError('')
    try {
      const decoded = decodeFilterShareCode(dialogValue)
      void store.importShare(dialogName.trim() || decoded.name, decoded.plan)
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const copyShare = () => {
    void navigator.clipboard.writeText(dialogValue).then(
      () => store.setToast({ tone: 'sage', text: l('Share code copied', '分享码已复制', '分享碼已複製') }),
      () => store.setToast({ tone: 'ember', text: l('Copy failed, select and copy manually', '复制失败，请手动复制', '複製失敗，請手動複製') }),
    )
  }

  return <>
    <ConfirmDialog open={dialog?.kind === 'rename'} onClose={close} busy={!!busy} title={l('Rename plan', '重命名方案', '重新命名方案')}
      footer={<>
        <Button disabled={!!busy} onClick={close}>{l('Cancel', '取消', '取消')}</Button>
        <Button variant="primary" disabled={!!busy || !dialogValue.trim()} onClick={() => dialog && 'planId' in dialog && void store.renameScheme(dialog.planId, dialogValue)}>{busy ? l('Saving…', '保存中…', '儲存中…') : l('Save name', '保存名称', '儲存名稱')}</Button>
      </>}>
      <Field label={l('Plan name', '方案名称', '方案名稱')}>
        <TextInput autoFocus required maxLength={80} value={dialogValue} disabled={!!busy} onChange={(event) => useLiveFilterStore.setState({ dialogValue: event.target.value })} />
      </Field>
      {error && <p className="fl-error" role="alert">{error}</p>}
    </ConfirmDialog>

    <ConfirmDialog open={dialog?.kind === 'uninstall'} onClose={close} busy={!!busy} title={l(`Uninstall “${plan?.name ?? ''}”?`, `卸载「${plan?.name ?? ''}」的过滤器？`, `卸載「${plan?.name ?? ''}」的篩選器？`)}
      description={l('You can install it again from the library.', '卸载后可在方案列表里重新安装。', '卸載後可在方案清單裡重新安裝。')}
      footer={<>
        <Button disabled={!!busy} onClick={close}>{l('Cancel', '取消', '取消')}</Button>
        <Button variant="danger" disabled={!!busy} onClick={() => dialog && 'planId' in dialog && void store.uninstallScheme(dialog.planId)}>{l('Uninstall', '确认卸载', '確認卸載')}</Button>
      </>}>
      {error && <p className="fl-error" role="alert">{error}</p>}
    </ConfirmDialog>

    <ConfirmDialog open={dialog?.kind === 'remove'} onClose={close} busy={!!busy} title={l(`Delete “${plan?.name ?? ''}”?`, `删除「${plan?.name ?? ''}」？`, `刪除「${plan?.name ?? ''}」？`)}
      description={l('This cannot be undone.', '删除后无法恢复。', '刪除後無法復原。')}
      footer={<>
        <Button disabled={!!busy} onClick={close}>{l('Cancel', '取消', '取消')}</Button>
        <Button variant="danger" disabled={!!busy} onClick={() => dialog && 'planId' in dialog && void store.deleteScheme(dialog.planId, removeFile)}>{l('Delete', '确认删除', '確認刪除')}</Button>
      </>}>
      {plan?.installed && <Switch label={l('Also delete the generated filter file', '同时删除游戏里的过滤器文件', '同時刪除遊戲裡的篩選器檔案')} checked={removeFile} disabled={!!busy} onCheckedChange={(checked) => useLiveFilterStore.setState({ removeFile: checked })} />}
      {error && <p className="fl-error" role="alert">{error}</p>}
    </ConfirmDialog>

    <ConfirmDialog open={dialog?.kind === 'import'} onClose={close} busy={!!busy} title={l('Import share code', '导入分享码', '匯入分享碼')}
      description={l('Paste a share code to create a local plan.', '粘贴分享码后，会在这里创建一个新的本地方案。', '貼上分享碼後，會在這裡建立一個新的本機方案。')}
      size="md"
      footer={<>
        <Button disabled={!!busy} onClick={close}>{l('Cancel', '取消', '取消')}</Button>
        <Button variant="primary" disabled={!!busy || !dialogValue.trim()} onClick={submitImport}>{l('Import plan', '导入方案', '匯入方案')}</Button>
      </>}>
      <div className="fl-form-stack">
        <Field label={l('Share code', '分享码', '分享碼')}>
          <TextArea required className="fl-textarea-code" placeholder={l('Paste a share code starting with POE2F', '粘贴 POE2F 开头的分享码', '貼上 POE2F 開頭的分享碼')} maxLength={1404096} value={dialogValue} disabled={!!busy} onChange={(event) => useLiveFilterStore.setState({ dialogValue: event.target.value })} />
        </Field>
        <Field label={l('Import name', '导入名称', '匯入名稱')} hint={l('Leave empty to use the name in the code.', '留空则使用分享码里的名称。', '留空則使用分享碼裡的名稱。')}>
          <TextInput maxLength={80} value={dialogName} disabled={!!busy} onChange={(event) => useLiveFilterStore.setState({ dialogName: event.target.value })} />
        </Field>
        {(localError || error) && <p className="fl-error" role="alert">{localError || error}</p>}
      </div>
    </ConfirmDialog>

    <ConfirmDialog open={dialog?.kind === 'share'} onClose={close} title={l('Share code', '分享码', '分享碼')}
      description={l('Copy the code below and send it to the other device.', '复制下面的分享码发给对方。', '複製下面的分享碼傳送給對方。')}
      size="md"
      footer={<>
        <Button onClick={close}>{l('Close', '关闭', '關閉')}</Button>
        <Button variant="primary" onClick={copyShare}><Copy />{l('Copy', '复制', '複製')}</Button>
      </>}>
      <TextArea aria-label={l('Share code', '分享码', '分享碼')} className="fl-textarea-code" value={dialogValue} readOnly onFocus={(event) => event.currentTarget.select()} />
    </ConfirmDialog>

    <ConfirmDialog open={dialog?.kind === 'discard'} onClose={close} title={l('Discard unsaved changes?', '放弃未保存的修改？', '放棄未儲存的修改？')}
      description={l('Returning to the library loses unsaved changes.', '返回方案库后，本次未保存的修改将丢失。', '返回方案庫後，本次未儲存的修改將遺失。')}
      footer={<>
        <Button onClick={close}>{l('Keep editing', '继续编辑', '繼續編輯')}</Button>
        <Button variant="danger" onClick={() => store.leaveEditor()}>{l('Discard changes', '放弃修改', '放棄修改')}</Button>
      </>} />

    <ConfirmDialog open={dialog?.kind === 'save-name'} onClose={close} busy={!!busy} title={l('Save new plan', '保存新方案', '儲存新方案')}
      description={l('Name this plan. You can rename it later in the library.', '给这个方案起个名字，之后可以在方案库里重命名。', '為這個方案起個名字，之後可以在方案庫裡重新命名。')}
      footer={<>
        <Button disabled={!!busy} onClick={close}>{l('Cancel', '取消', '取消')}</Button>
        <Button variant="primary" disabled={!!busy || !dialogName.trim()} onClick={() => void store.saveDraft()}>{busy ? l('Saving…', '保存中…', '儲存中…') : l('Save plan', '保存方案', '儲存方案')}</Button>
      </>}>
      <Field label={l('Plan name', '方案名称', '方案名稱')}>
        <TextInput autoFocus required maxLength={80} value={dialogName} disabled={!!busy} onChange={(event) => useLiveFilterStore.setState({ dialogName: event.target.value })} />
      </Field>
      {error && <p className="fl-error" role="alert">{error}</p>}
    </ConfirmDialog>
  </>
}
