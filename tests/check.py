"""Browser integration tests and design exports. Requires Playwright, Chromium and Pillow."""
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from functools import partial
from pathlib import Path
from threading import Thread
import hashlib,json,shutil,sys,os,time
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1];ui=root/'assets/ui'
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ui)))
Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('AZ_CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox'])
    ctx=browser.new_context(viewport={'width':412,'height':860},device_scale_factor=2,locale='ar')
    p=ctx.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
    p.goto(base);p.wait_for_selector('[data-a="next"]')
    def click(a,v=None): p.locator('[data-a="'+a+'"]'+('' if v is None else '[data-v="'+str(v)+'"]')).first.click()
    def get(s):return p.evaluate(s)
    def wait(s):
        deadline=time.monotonic()+12
        while time.monotonic()<deadline:
            if get(s):return
            p.wait_for_timeout(100)
        raise AssertionError((s,p.locator('body').inner_text()))
    click('next');click('next');click('finish');assert get('page')==5
    click('sample','coast');wait('page===7');click('preview');wait('document.querySelector("video").videoHeight===720');click('nav',8);click('quality',1);click('nav',9);click('enqueue','now')
    wait('state.jobs[0].status==="done"')
    digest=get("""async()=>{const b=await AZ.blob('get',state.jobs[0].id);return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join('')}""")
    assert digest==hashlib.sha256((ui/'media/coast-360.mp4').read_bytes()).hexdigest()
    click('file');click('play');wait('page===15 && document.querySelector("video").readyState>=1');assert get('document.querySelector("video").videoHeight')==360
    p.reload();wait('page===5');assert get('state.jobs.length')==1
    click('nav',14);click('file');click('fav');click('rename');p.locator('#answer').fill('ملفي');click('yes')
    click('back');assert get('state.jobs[0].name')=='ملفي'
    click('nav',19);click('newFolder');p.locator('#answer').fill('السفر');click('yes');click('back');click('select');click('moveSelected');p.get_by_role('button',name='السفر',exact=True).click();assert get('state.jobs[0].folder')=='السفر'
    click('nav',5);p.locator('#link').fill('not a URL');click('analyze');wait('page===27');click('nav',5)
    click('nav',12);p.locator('#batch').fill('az:sample/tone\naz:sample/falls\nbad');click('checkBatch');wait('batch.length===3');click('startBatch');wait('state.jobs.filter(j=>j.status==="done").length===3')
    click('nav',25);click('nav',22);click('theme');click('lang');assert get('document.documentElement.dir')=='ltr';p.reload();wait('page===5');assert get('state.light && state.lang==="en"')
    # Controlled source responses, including an original asset with known bytes.
    def respond(route):
        req=route.request;path=req.url.split('fixture.test')[-1]
        headers={'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'content-length,content-type'}
        if path.endswith('clip.mp4'):
            data=(ui/'media/coast-720.mp4').read_bytes()
            route.fulfill(status=200,headers={**headers,'Content-Type':'video/mp4','Content-Length':str(len(data))},body=b'' if req.method=='HEAD' else data);return
        link='https://fixture.test/clip.mp4'
        if path=='/broken.mp4':
            if req.method=='HEAD':route.fulfill(status=200,headers={**headers,'Content-Type':'video/mp4','Content-Length':'256'},body=b'')
            else:route.abort('failed')
            return
        if path.startswith('/api/v1/videos/'):obj={'name':'Source','downloadEnabled':'denied' not in path,'files':[{'fileDownloadUrl':link,'resolution':{'id':720},'size':290000}]}
        elif path.startswith('/api/v1/statuses/'):obj={'visibility':'public','media_attachments':[{'url':link,'description':'Source clip','meta':{'original':{'height':720}}}]}
        elif path.endswith('.az-media.json'):obj={'version':1,'downloadAllowed':True,'title':'Original','post':'https://www.instagram.com/reel/az-demo/','variants':[{'file':link,'height':720,'watermarkFree':True}]}
        else:route.fulfill(status=200,content_type='text/html',headers=headers,body='unsupported');return
        route.fulfill(status=200,content_type='application/json',headers=headers,body=json.dumps(obj))
    p.route('https://fixture.test/**',respond)
    for url in ['/w/test','/@author/123','/clip.mp4','/original.az-media.json']:
        get("analyze('https://fixture.test"+url+"')");assert get('page===7'),url
    get("analyze('https://fixture.test/w/denied')");assert get("page===27 && failure==='private'")
    get("state.clean=true;analyze('https://fixture.test/clip.mp4')");assert get("failure==='clean' && page===27")
    get("analyze('https://fixture.test/original.az-media.json')");assert get('item.options[0].clean===true && page===7')
    click('nav',8);click('nav',9);click('enqueue','hold');assert get("state.jobs[0].status==='held'");click('run');wait("state.jobs[0].status==='done'")
    get("AZ.bind('https://www.instagram.com/reel/az-demo/','https://fixture.test/original.az-media.json')")
    get("analyze('https://www.instagram.com/reel/az-demo/?utm_source=share')");assert get("page===7 && item.options[0].clean===true")
    get("state.clean=false;analyze('https://fixture.test/broken.mp4')");click('nav',8);click('nav',9);click('enqueue','now')
    wait("state.jobs[0].status==='failed'");assert get("state.jobs.filter(j=>j.status==='done').length===4")
    print('PASS mapped Instagram post resolves to publisher original; transfer failure preserves four completed files.')
    print('PASS onboarding; analysis; 360p selection; SHA-256 download integrity; video dimensions; persistence; rename, favorites and folders; batch and invalid URL; English/light; PeerTube and Mastodon fixtures; denied and clean-only gates; publisher manifest; held task release.')
    if '--export' in sys.argv:
        p.evaluate((root/'tests/gallery.js').read_text()+'\n;void 0')
        p.add_style_tag(content='.shell .nav{position:absolute} .shell{min-height:100vh}')
        for theme in ['dark','light']:
            out=root/'design'/theme;out.mkdir(parents=True,exist_ok=True)
            for n in range(1,28):
                p.evaluate('([n,theme])=>window.designFrame(n,theme)',[n,theme])
                p.evaluate('document.fonts.ready');p.wait_for_timeout(200)
                assert get("document.documentElement.scrollWidth<=innerWidth"),(theme,n)
                p.screenshot(path=str(out/f'AZ-{n:02}.png'),animations='disabled',full_page=True)
        print('PASS 54 Arabic design exports and horizontal overflow checks at 412 CSS px.')
    p.set_viewport_size({'width':320,'height':640});get('state.lang="en";switchTo(5)');assert get("document.documentElement.scrollWidth<=innerWidth")
    assert not errors,errors
    browser.close()
server.shutdown()
