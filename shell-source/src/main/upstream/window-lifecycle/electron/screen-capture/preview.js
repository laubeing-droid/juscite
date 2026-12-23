"use strict";

let imageUrl = null;
window.capturePreview.onImage((bytes) => {
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  document.getElementById("capture").src = imageUrl;
});
// P13-W41：关窗（导航/销毁均触发 pagehide）时释放对象 URL，不留 Blob 残留。
window.addEventListener("pagehide", () => {
  if (imageUrl) URL.revokeObjectURL(imageUrl);
});
