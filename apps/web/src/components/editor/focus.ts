/** Camera focus requests are sent as a window event so panels don't import the WebGL viewport. */
export function focusOn(x: number, z: number, r = 30) {
  window.dispatchEvent(new CustomEvent('dt:focus', { detail: { x, z, r } }));
}
