"""Bundle Cairo from the Google Fonts OFL distribution during setup, for offline display."""
from pathlib import Path
import tempfile, urllib.request, shutil
dest=Path(__file__).resolve().parents[1]/'assets/ui/fonts'
base='https://raw.githubusercontent.com/google/fonts/main/ofl/cairo/'
def prepare():
    if (dest/'Cairo.ttf').exists(): return
    try:
        with tempfile.TemporaryDirectory() as tmp:
            staged=Path(tmp)
            for remote,local in [('Cairo%5Bslnt,wght%5D.ttf','Cairo.ttf'),('OFL.txt','LICENSE-Cairo.txt')]:
                with urllib.request.urlopen(base+remote,timeout=12) as response:
                    (staged/local).write_bytes(response.read())
            if (staged/'Cairo.ttf').read_bytes()[:4]!=b'\x00\x01\x00\x00':raise ValueError('Unexpected font format')
            for f in staged.iterdir():shutil.copy(f,dest/f.name)
            (dest/'cairo.css').write_text("@font-face{font-family:Cairo;src:url(Cairo.ttf) format('truetype');font-weight:200 1000;font-display:swap}")
    except (OSError,ValueError) as err:print('Cairo unavailable. Bundled Arabic fallback remains active.',type(err).__name__)
if __name__=='__main__':prepare()
