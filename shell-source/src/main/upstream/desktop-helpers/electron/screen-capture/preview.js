"use strict";

let imageUrl = null;
window.capturePreview.onImage((bytes) => {
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  document.getElementById("capture").src = imageUrl;
});
