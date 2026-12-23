/** Let the page handle a click between two long steps. */
export function letPageAnswer(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve))
}

/** Let the page draw what changed before a long step. A page in the background draws nothing, so there is a time limit. */
export function letPageDraw(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 100)
    requestAnimationFrame(() => setTimeout(resolve))
  })
}
