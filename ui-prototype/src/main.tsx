import { createRoot } from 'react-dom/client'
import { BattleHud } from './BattleHud'
import './hud.css'

/** 原型入口，由 index.html 提供挂载节点。 */
const root = document.getElementById('root')
if (!root) throw new Error('没有找到界面挂载节点')
createRoot(root).render(<BattleHud />)
