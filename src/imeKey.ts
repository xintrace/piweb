/** 判断一次键盘事件是否发生在输入法（IME）组合期间的最小事件形状。 */
export interface ImeKeyEventLike {
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
}

/**
 * 输入法组合期间的按键不应被应用当成普通快捷键处理。
 * - Chrome / Firefox：keydown 上 isComposing 为 true
 * - Safari：提交组合的 Enter 上 isComposing 仍为 false，但 keyCode 是 229
 */
export function isImeComposingKey(event: ImeKeyEventLike): boolean {
  if (event.isComposing === true || event.nativeEvent?.isComposing === true) return true;
  return event.keyCode === 229 || event.nativeEvent?.keyCode === 229;
}
