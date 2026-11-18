/*
 * 颜料纹理：叠在彩色色块（资源条、珐琅牌、纹章底色、状态图标）上，
 * 低频的暗斑做出浓淡不均，高频的暗色细粒做出颜料沉积。
 * SVG 纹章通过 <image href> 使用，HTML 色块通过 CSS 变量 --tex-pigment 使用（main.tsx 注入）。
 * 换真实素材时把 PIGMENT_URL 改成图片路径即可，例如 '/textures/pigment.png'。
 */
const PIGMENT_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>
<filter id='m' x='0' y='0' width='100%' height='100%'><feTurbulence type='fractalNoise' baseFrequency='.04' numOctaves='3' seed='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .08  0 0 0 0 .04  0 0 0 0 .02  1.35 0 0 0 -.48'/></filter>
<filter id='g' x='0' y='0' width='100%' height='100%'><feTurbulence type='fractalNoise' baseFrequency='.7' numOctaves='2' seed='9' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .08  0 0 0 0 .04  0 0 0 0 .02  .8 0 0 0 -.26'/></filter>
<rect width='160' height='160' filter='url(#m)'/>
<rect width='160' height='160' filter='url(#g)'/>
</svg>`

export const PIGMENT_URL = `data:image/svg+xml,${encodeURIComponent(PIGMENT_SVG)}`
