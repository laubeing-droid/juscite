"""Convert a single bounded raster. Read stdin and write stdout only."""
import io
import sys

try:
    from PIL import Image, ImageChops
except ImportError:
    sys.exit(42)

Image.MAX_IMAGE_PIXELS = 20000000
with Image.open(io.BytesIO(sys.stdin.buffer.read()), formats=("JPEG", "PNG", "WEBP")) as src:
    if src.width * src.height > Image.MAX_IMAGE_PIXELS:
        sys.exit(43)
    image = src.convert("RGBA")
    if sys.argv[1] == "key":
        color, tolerance = sys.argv[2], int(sys.argv[3])
        diff = ImageChops.difference(image.convert("RGB"), Image.new("RGB", image.size, color))
        r, g, b = diff.split()
        mask = ImageChops.lighter(ImageChops.lighter(r, g), b)
        image.putalpha(ImageChops.multiply(image.getchannel("A"), mask.point(lambda v: 0 if v <= tolerance else 255)))
    else:
        image.thumbnail((4096, 4096))
    image.save(sys.stdout.buffer, format="PNG")
