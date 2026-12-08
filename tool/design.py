"""Export Arabic design boards from the UI's real compositions. Not a device screenshot."""
from pathlib import Path
from functools import lru_cache
from io import BytesIO
import re,sys,subprocess,tempfile,json
from lxml import html,etree
from PIL import Image,ImageDraw,ImageFont,ImageOps
import numpy as np
import fitz
root=Path(__file__).resolve().parents[1];assets=root/'assets/ui'
W=824;M=36
@lru_cache(256)
def font(n,b=False,latin=False):
    if latin:return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans'+('-Bold' if b else '')+'.ttf',n)
    return ImageFont.truetype('/usr/share/fonts/truetype/noto/NotoSansArabic-'+('Bold' if b else 'Regular')+'.ttf',n)
def clean(e):return ' '.join(' '.join(e.itertext()).split())
def cls(e):return set(e.get('class','').split())
def first(e,x):
    n=e.xpath(x);return n[0] if n else None
def words(s,width,size,b=False):
    f=font(size,b,bool(re.search('[A-Za-z%]',s)));arr=[];line=''
    for word in s.split():
        t=(line+' '+word).strip()
        if line and f.getlength(t)>width:arr.append(line);line=word
        else:line=t
    if line:arr.append(line)
    return arr
class Board:
 def __init__(self,theme):
    self.light=theme=='light';self.bg,self.card,self.ed,self.fg,self.mute,self.a=(('#f1f8fa','#ffffff','#bad7dc','#102d40','#476271','#007a76') if self.light else ('#061525','#102d40','#2b5268','#ffffff','#a8bdcc','#00e5d4'))
    self.im=Image.new('RGB',(W,4200),self.bg);self.d=ImageDraw.Draw(self.im)
    for y in range(240):
        x=int(290*(1-y/240)**1.65)
        self.d.line((0,y,x,y),fill=('#c0efeb' if self.light else '#063043'))
        if x>0:self.d.line((x,y,x+2,y),fill=self.a)
 def rect(self,x,y,w,h,fill=None,edge=None,r=24):
    x,y,w,h=map(int,(x,y,w,h))
    if w<3 or h<3:return
    fill=fill or self.card
    colors={'#102d40':('#173b4d','#0a2131'),'#ffffff':('#ffffff','#f1f9f9'),'#00dfce':('#58fff0','#00b9b6')}
    top,bottom=colors.get(fill,(fill,fill))
    def rgb(s):return tuple(int(s[k:k+2],16) for k in (1,3,5))
    strip=Image.new('RGB',(1,2));strip.putdata([rgb(top),rgb(bottom)])
    mask=Image.new('L',(w,h));ImageDraw.Draw(mask).rounded_rectangle((0,0,w-1,h-1),r,fill=255)
    self.im.paste(strip.resize((w,h),Image.Resampling.BILINEAR),(x,y),mask)
    self.d.rounded_rectangle((x,y,x+w,y+h),radius=r,outline=edge or self.ed,width=2)
 def text(self,s,x,y,w,size=26,b=False,center=False,col=None):
    lines=words(s,max(20,w),size,b)
    for line in lines:
        f=font(size,b,bool(re.search('[A-Za-z%▮▶━◉]',line)))
        if f.getlength(line)>w:
            while len(line)>3 and f.getlength(line+'…')>w:line=line[:-1]
            line+='…'
        self.d.text((x+w/2 if center else x+w,y),line,font=f,fill=col or self.fg,anchor='mt' if center else 'rt',direction='rtl')
        y+=int(size*1.52)
    return y
 def image(self,src,x,y,w,h,fit=True,r=20):
    if not src:return
    p=assets/src
    if not p.exists():return
    a=Image.open(p).convert('RGB')
    a=ImageOps.fit(a,(int(w),int(h))) if fit else a.resize((int(w),int(h)))
    mask=Image.new('L',a.size);ImageDraw.Draw(mask).rounded_rectangle((0,0,a.width-1,a.height-1),r,fill=255)
    self.im.paste(a,(int(x),int(y)),mask)
 def icon(self,e,x,y,size,col=None):
    svg=first(e,'.//svg')
    if svg is None:return
    xml=etree.tostring(svg,encoding='unicode').replace('currentColor',col or self.a).replace('<svg ','<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" ',1)
    try:
        doc=fitz.open(stream=xml.encode(),filetype='svg');pix=doc[0].get_pixmap(matrix=fitz.Matrix(size/24,size/24),alpha=True);img=Image.open(BytesIO(pix.tobytes('png'))).convert('RGBA');self.im.paste(img,(int(x),int(y)),img)
    except RuntimeError:pass
 def draw(self,e,x,y,w):
    c=cls(e);tag=e.tag
    if tag in ['h1','h2','h3','p']:
        size={'h1':52,'h2':35,'h3':30,'p':26}[tag];return self.text(clean(e),x,y+8,w,size,tag!='p',False,self.mute if tag=='p' else self.fg)+12
    if tag=='img':
        h=w*.48 if 'zoom' not in c else w*.7;self.image(e.get('src'),x,y,w,h);return y+h+14
    if 'hero' in c or 'intro' in c:
        intro='intro'in c;img=first(e,'.//img');iw=310 if img is not None and 'art'in cls(img) else (185 if intro else 144)
        y+=135 if intro else 16
        if img is not None:
            ih=iw*.70 if 'art'in cls(img) else iw;self.image(img.get('src'),x+(w-iw)/2,y,iw,ih,False,30);y+=ih+20
        for child in e:
            if child.tag in ('h1','p') or 'tag'in cls(child):y=self.text(clean(child),x+14,y,w-28,46 if child.tag=='h1' else 27,child.tag=='h1',True,self.mute if child.tag=='p' else self.fg)+12
        if intro:
            for k in range(3):self.d.ellipse((W/2-22+k*18,y+12,W/2-13+k*18,y+21),fill=self.a if k==1 else self.ed)
            y+=155
        return y+14
    if 'row'in c:
        b=first(e,'.//b');sm=first(e,'.//small');name=clean(b) if b is not None else clean(e);sub=clean(sm) if sm is not None else ''
        width=w-132;h=max(100,34+len(words(name,width,28,True))*41+len(words(sub,width,24))*36)
        self.rect(x,y,w,h,edge=self.a if 'selected' in c else self.ed);self.rect(x+w-84,y+18,60,60,r=18);self.icon(e,x+w-70,y+32,32)
        yy=self.text(name,x+24,y+18,width,28,True)
        if sub:self.text(sub,x+24,yy,width,24,col=self.mute)
        if 'selected'in c:self.d.ellipse((x+16,y+22,x+28,y+34),fill=self.a)
        return y+h+12
    if 'field'in c or tag in ('textarea','select'):
        node=first(e,'.//input') if 'field'in c else e;value=(node.get('value') or node.get('placeholder') or clean(node)) if node is not None else ''
        self.rect(x,y,w,84,edge=self.a);self.icon(e,x+w-60,y+25,34);self.text(value.splitlines()[0] if value else '',x+20,y+27,w-96,24,col=self.mute);return y+100
    if 'chips'in c or 'meta'in c:
        X=x+w;yy=y
        for child in e:
            s=clean(child)
            if not s:continue
            width=min(w,max(76,int(font(23).getlength(s))+38))
            if X-width<x:yy+=61;X=x+w
            self.rect(X-width,yy,width,46,edge=self.a if 'active'in cls(child) else self.ed,r=22)
            self.text(s,X-width+4,yy+10,width-8,22,center=True,col=self.a);X-=width+9
        return yy+60
    if 'grid'in c:
        a=list(e);cw=(w-16)/2
        for i in range(0,len(a),2):
            end=self.draw(a[i],x+cw+16,y,cw);other=self.draw(a[i+1],x,y,cw) if i+1<len(a) else y;y=max(end,other)
        return y
    if 'media'in c:
        im=first(e,'.//img');h=w*.52;self.rect(x,y,w,h+123)
        if im is not None:self.image(im.get('src'),x+2,y+2,w-4,h)
        b=first(e,'.//b');sm=first(e,'.//small')
        if b is not None:self.text(clean(b),x+14,y+h+15,w-28,24,True)
        if sm is not None:self.text(clean(sm),x+14,y+h+61,w-28,21,col=self.mute)
        return y+h+139
    if tag=='button':
        s=clean(e);isTile='tile'in c;primary='primary'in c;h=111 if isTile else 73
        if 'link'in c:
            return self.text(s,x,y+8,w,24,False,False,self.a)+6
        self.rect(x,y,w,h,fill='#00dfce' if primary else self.card,edge='#59fff0' if primary else self.ed,r=25)
        if isTile:self.icon(e,x+w/2-19,y+10,38)
        self.text(s,x+8,y+(63 if isTile else 23),w-16,25,True,True,'#002829' if primary else self.fg);return y+h+14
    if 'empty'in c or 'visual'in c:
        self.rect(x,y,w,161);self.icon(e,x+w/2-21,y+15,42);b=first(e,'.//h3');p=first(e,'.//p')
        if b is not None:self.text(clean(b),x+14,y+68,w-28,28,True,True)
        if p is not None:self.text(clean(p),x+14,y+116,w-28,21,False,True,self.mute)
        return y+177
    if 'keyval'in c:
        ch=list(e);self.text(clean(ch[0]),x,y+10,w/2,24,False,False,self.mute);self.text(clean(ch[-1]),x+w/2,y+10,w/2,24,True);self.d.line((x,y+53,x+w,y+53),fill=self.ed);return y+58
    if 'bar'in c:
        self.rect(x,y,w,12,r=6);pct=int(re.search(r'(\d+)%',e[0].get('style'))[1]);self.d.rounded_rectangle((x+w*(1-pct/100),y,x+w,y+12),radius=6,fill=self.a);return y+25
    if 'glass'in c:
        inner=Image.new('RGB',(W,4200),self.card);old=self.im;self.im=inner;self.d=ImageDraw.Draw(inner);end=y+18
        for ch in e:end=self.draw(ch,x+18,end,w-36)
        self.im=old;self.d=ImageDraw.Draw(old);self.rect(x,y,w,end-y+4)
        if end>y+15:old.paste(inner.crop((int(x+12),int(y+12),int(x+w-12),int(end))),(int(x+12),int(y+12)))
        return end+20
    if 'flex'in c:
        im=first(e,'.//img');b=first(e,'.//b');sub=first(e,'.//div[@class="sub"]')
        if im is not None:self.image(im.get('src'),x+w-108,y,108,92)
        if b is not None:self.text(clean(b),x+8,y+6,w-140,27,True)
        if sub is not None:self.text(clean(sub),x+8,y+58,w-140,23,col=self.mute)
        return y+110
    if tag in ('audio','video'):
        if tag=='video':self.image(e.get('poster'),x,y,w,w*.56);y+=w*.56
        self.rect(x,y,w,64);self.text('▶     0:00   ━━━━━━━━━    ◉',x+16,y+15,w-32,23,center=True);return y+78
    if tag=='label':return self.text(clean(e),x,y+8,w,25)+12
    if 'spinner'in c:self.d.arc((W/2-39,y,W/2+39,y+78),-65,220,fill=self.a,width=5);return y+100
    if 'wave'in c:
        return y
    for child in e:y=self.draw(child,x,y,w)
    return y
 def export(self,frame,target):
    dom=html.fromstring(frame);hdr=first(dom,'.//header');y=60
    self.text('9:41',M,20,84,23,True,True);self.text('▮▮▮   100%',W-164,20,124,21,True,True)
    if hdr is not None:
        self.rect(M,y,107,45,r=22);self.text('PRO',M,y+10,107,22,True,True,self.a);self.image('media/az.webp',W/2-163,y-1,55,53,False,12);self.text('AZ Downloader',W/2-105,y+10,276,25,True,True)
        self.rect(W-M-52,y,52,51,r=15);self.icon(hdr,W-M-39,y+13,26);y+=86
    main=first(dom,'.//main')
    for child in main:y=self.draw(child,M,y,W-2*M)
    nav=first(dom,'.//nav');H=int(max(1560,y+(156 if nav is not None else 80)));self.im=self.im.crop((0,0,W,H));self.d=ImageDraw.Draw(self.im)
    if nav is not None:
        ny=H-133;self.rect(20,ny,W-40,105,r=35);cw=(W-66)/5
        for i,ch in enumerate(nav):
            x=W-33-(i+1)*cw;active='active'in cls(ch)
            if active:self.rect(x+3,ny+5,cw-6,95,edge=self.a,r=29)
            self.icon(ch,x+cw/2-16,ny+15,32,self.a if active else self.fg);self.text(clean(ch),x+3,ny+58,cw-6,21,True,True,self.a if active else self.mute)
    self.d.rounded_rectangle((W/2-54,H-15,W/2+54,H-10),3,fill=self.mute);self.im.save(target,optimize=True)
if __name__=='__main__':
 with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(['node',str(root/'tests/logic.cjs'),tmp],check=True)
    for theme in ['dark','light']:
        out=root/'design'/theme;out.mkdir(parents=True,exist_ok=True)
        for i in range(1,28):Board(theme).export((Path(tmp)/f'{theme}-{i}.html').read_text(),out/f'AZ-{i:02}.png')
