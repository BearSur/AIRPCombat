import '@fontsource/noto-serif-sc/400.css'
import '@fontsource/noto-serif-sc/600.css'
import '@fontsource/noto-serif-sc/700.css'
import '@fontsource/eb-garamond/400.css'
import '@fontsource/eb-garamond/600.css'
import '@fontsource/im-fell-english/400.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './materials.css'
import './styles.css'
import { PIGMENT_URL } from './textures'

document.documentElement.style.setProperty('--tex-pigment', `url("${PIGMENT_URL}")`)

createRoot(document.getElementById('root')!).render(<App />)
