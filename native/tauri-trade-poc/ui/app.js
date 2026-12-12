const { invoke } = window.__TAURI__.core

for (const [realm, title] of [['cn', '国服 · poe.game.qq.com'], ['global', '国际服 · www.pathofexile.com']]) {
  const row = document.querySelector('#realm').content.firstElementChild.cloneNode(true)
  row.querySelector('h2').textContent = title
  const output = row.querySelector('output')
  const league = row.querySelector('input[name="league"]')
  if (realm === 'global') league.value = 'Standard'
  const buttons = [...row.querySelectorAll('button')]
  for (const button of buttons) {
    button.addEventListener('click', async () => {
      const { action } = button.dataset
      if (action === 'clear' && !window.confirm(`清除此 PoC 中 ${title} 的登录态和站点数据？`)) return
      for (const target of buttons) target.disabled = true
      output.textContent = '正在处理…'
      try {
        output.textContent = await invoke('market', { realm, action, league: action === 'trade' ? league.value : null })
      } catch (error) {
        output.textContent = `失败：${error}`
      } finally {
        for (const target of buttons) target.disabled = false
      }
    })
  }
  document.querySelector('#realms').append(row)
}
