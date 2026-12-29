import { describe, expect, it } from 'vitest'
import { fitWorkbenchWidths, resizeWorkbenchPane, workbenchPanelMode } from './workbench-layout'

const both = { leftPanelVisible: true, rightPanelVisible: true }

describe('workbench native-width layout and keyboard splitters', () => {
  it('keeps the four-column layout in a wide native window', () => {
    expect(workbenchPanelMode(1600, true)).toEqual({ autoCollapseLeft: false, rightPanelOverlay: false })
  })

  it('collapses projects before switching the right panel to an overlay', () => {
    expect(workbenchPanelMode(1079, true)).toEqual({ autoCollapseLeft: false, rightPanelOverlay: false })
    expect(workbenchPanelMode(1078, true)).toEqual({ autoCollapseLeft: true, rightPanelOverlay: false })
    expect(workbenchPanelMode(1024, true)).toEqual({ autoCollapseLeft: true, rightPanelOverlay: false })
  })

  it('reaches the overlay at real supported window widths without lowering the native minimum', () => {
    for (const width of [900, 960, 1023]) {
      expect(workbenchPanelMode(width, true)).toEqual({ autoCollapseLeft: true, rightPanelOverlay: true })
    }
  })

  it('keeps projects available when the narrow window has no right panel', () => {
    expect(workbenchPanelMode(900, false)).toEqual({ autoCollapseLeft: false, rightPanelOverlay: false })
  })

  it('includes the actual 48px activity rail and both dividers in the minimum four columns', () => {
    const fitted = fitWorkbenchWidths(1079, 256, 560, both)
    expect(fitted).toEqual({ left: 224, right: 320 })
    expect(1079 - 48 - 4 - fitted.left - 3 - fitted.right).toBe(480)
  })

  it('preserves the main 480px after projects collapse in the intermediate range', () => {
    const fitted = fitWorkbenchWidths(1024, 300, 720, { leftPanelVisible: false, rightPanelVisible: true })
    expect(fitted.right).toBe(493)
    expect(1024 - 48 - 3 - fitted.right).toBe(480)
  })

  it('restores the original width preferences when a narrow viewport becomes wide again', () => {
    const preference = { left: 300, right: 600 }
    const before = fitWorkbenchWidths(1600, preference.left, preference.right, both)
    fitWorkbenchWidths(900, preference.left, preference.right, { leftPanelVisible: false, rightPanelVisible: false })
    expect(fitWorkbenchWidths(1600, preference.left, preference.right, both)).toEqual(before)
    expect(before).toEqual(preference)
  })

  it('moves the left boundary in the direction of the arrow', () => {
    expect(resizeWorkbenchPane(1600, 256, 560, both, 'left', 'ArrowRight')).toEqual({ left: 272, right: 560 })
    expect(resizeWorkbenchPane(1600, 256, 560, both, 'left', 'ArrowLeft')).toEqual({ left: 240, right: 560 })
  })

  it('moves the right boundary in the direction of the arrow, resizing the right pane inversely', () => {
    expect(resizeWorkbenchPane(1600, 256, 560, both, 'right', 'ArrowRight')).toEqual({ left: 256, right: 544 })
    expect(resizeWorkbenchPane(1600, 256, 560, both, 'right', 'ArrowLeft')).toEqual({ left: 256, right: 576 })
  })

  it('uses the same allowed left bounds for Home/End and repeated arrows', () => {
    expect(resizeWorkbenchPane(1600, 224, 560, both, 'left', 'ArrowLeft')?.left).toBe(224)
    expect(resizeWorkbenchPane(1600, 384, 560, both, 'left', 'ArrowRight')?.left).toBe(384)
    expect(resizeWorkbenchPane(1600, 300, 560, both, 'left', 'Home')?.left).toBe(224)
    expect(resizeWorkbenchPane(1600, 300, 560, both, 'left', 'End')?.left).toBe(384)
  })

  it('clamps right keyboard movement to the actual available main space', () => {
    const collapsed = { leftPanelVisible: false, rightPanelVisible: true }
    expect(resizeWorkbenchPane(1024, 256, 493, collapsed, 'right', 'End')?.right).toBe(493)
    expect(resizeWorkbenchPane(1024, 256, 493, collapsed, 'right', 'ArrowLeft')?.right).toBe(493)
    expect(resizeWorkbenchPane(1024, 256, 493, collapsed, 'right', 'Home')?.right).toBe(320)
  })

  it('allows the inspector to grow after the project pane used all the spare space', () => {
    const width = 1164
    const leftMax = resizeWorkbenchPane(width, 256, 320, both, 'left', 'End')!
    expect(leftMax).toEqual({ left: 309, right: 320 })
    expect(resizeWorkbenchPane(width, leftMax.left, leftMax.right, both, 'right', 'ArrowLeft'))
      .toEqual({ left: 293, right: 336 })
    const rightMax = resizeWorkbenchPane(width, leftMax.left, leftMax.right, both, 'right', 'End')!
    expect(rightMax).toEqual({ left: 224, right: 405 })
    expect(width - 48 - 4 - rightMax.left - 3 - rightMax.right).toBe(480)
    expect(resizeWorkbenchPane(width, rightMax.left, rightMax.right, both, 'left', 'End')).toEqual(leftMax)
  })

  it('leaves Tab, Escape and typing to their normal focus and input actions', () => {
    for (const key of ['Tab', 'Escape', 'a', 'ArrowUp']) {
      expect(resizeWorkbenchPane(1600, 256, 560, both, 'left', key)).toBeNull()
    }
  })
})
