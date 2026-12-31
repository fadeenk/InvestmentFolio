const ANCHORS: Record<string, CanvasTextAlign> = { start: 'left', middle: 'center', end: 'right' }

function fontOf({ fontWeight, fontSize, fontFamily }: CSSStyleDeclaration): string {
  return `${fontWeight} ${fontSize} ${fontFamily}`
}

function loadFont(text: SVGTextElement): Promise<unknown> {
  const { fontWeight, fontSize, fontFamily } = getComputedStyle(text)
  return document.fonts.load(`${fontWeight} ${fontSize} ${fontFamily.split(',')[0]}`, text.textContent ?? '')
}

function outlineOf(el: Element): Path2D | null {
  const at = (name: string): number => Number(el.getAttribute(name) ?? 0)
  const path = new Path2D(el.tagName === 'path' ? (el.getAttribute('d') ?? '') : undefined)
  switch (el.tagName) {
    case 'path':
      return path
    case 'rect':
      path.roundRect(at('x'), at('y'), at('width'), at('height'), at('rx'))
      return path
    case 'circle':
      path.arc(at('cx'), at('cy'), at('r'), 0, 2 * Math.PI)
      return path
    case 'line':
      path.moveTo(at('x1'), at('y1'))
      path.lineTo(at('x2'), at('y2'))
      return path
    default:
      return null
  }
}

function paint(ctx: CanvasRenderingContext2D, el: SVGGraphicsElement, scale: number, parentOpacity: number): void {
  const style = getComputedStyle(el)
  const opacity = parentOpacity * Number(style.opacity)
  if (el.tagName === 'g' || el.tagName === 'svg') {
    for (const child of el.children) paint(ctx, child as SVGGraphicsElement, scale, opacity)
    return
  }

  const matrix = el.getCTM()!
  ctx.setTransform(matrix.a * scale, matrix.b * scale, matrix.c * scale, matrix.d * scale, matrix.e * scale, matrix.f * scale)
  ctx.globalAlpha = opacity
  ctx.fillStyle = style.fill

  if (el.tagName === 'text') {
    ctx.font = fontOf(style)
    ctx.textAlign = ANCHORS[style.textAnchor] ?? 'left'
    ctx.fillText(el.textContent!.trim(), Number(el.getAttribute('x') ?? 0), Number(el.getAttribute('y') ?? 0))
    return
  }

  const outline = outlineOf(el)
  if (!outline) return
  if (style.fill !== 'none') ctx.fill(outline)
  if (style.stroke === 'none') return
  ctx.strokeStyle = style.stroke
  ctx.lineWidth = Number.parseFloat(style.strokeWidth)
  ctx.lineCap = style.strokeLinecap as CanvasLineCap
  ctx.lineJoin = style.strokeLinejoin as CanvasLineJoin
  ctx.stroke(outline)
}

export async function svgToPng(svg: SVGSVGElement, scale: number): Promise<Blob> {
  await Promise.all([...svg.querySelectorAll('text')].map(loadFont))

  const canvas = document.createElement('canvas')
  canvas.width = Number(svg.getAttribute('width')) * scale
  canvas.height = Number(svg.getAttribute('height')) * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('The browser gave no canvas.')
  paint(ctx, svg, scale, 1)

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The browser made no image.'))), 'image/png')
  })
}
