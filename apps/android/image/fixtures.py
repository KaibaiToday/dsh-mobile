"""Generate real encoded adversarial fixtures; Pillow is used only on the build host."""
import sys, pathlib, struct, zlib
from PIL import Image
root = pathlib.Path(sys.argv[1]); root.mkdir(parents=True, exist_ok=True)
im = Image.new('RGB', (40, 24), (21, 160, 230))
im.save(root / 'opaque.png'); im.save(root / 'opaque.jpg', quality=90)
a = Image.new('RGBA', (40, 24), (240, 20, 40, 100)); a.save(root / 'alpha.png')
exif = Image.Exif(); exif[274] = 6; im.save(root / 'exif.jpg', exif=exif)
im.save(root / 'animated.png', save_all=True, append_images=[Image.new('RGB', im.size, 'red')], duration=100, loop=0)
im.save(root / 'static.webp'); im.save(root / 'static.gif')
for name in ['opaque.png', 'opaque.jpg']:
    data = (root / name).read_bytes(); (root / ('truncated-' + name)).write_bytes(data[:-12])
    (root / ('trailing-' + name)).write_bytes(data + b'garbage')
p = bytearray((root / 'opaque.png').read_bytes()); p[29] ^= 1; (root / 'bad-crc.png').write_bytes(p)
p = bytearray((root / 'opaque.png').read_bytes()); p[16:24] = struct.pack('>II', 100000, 100000)
p[29:33] = struct.pack('>I', zlib.crc32(p[12:29])); (root / 'huge.png').write_bytes(p)
print('real fixtures:', len(list(root.iterdir())))
