"""Run after pnpm build with Python Playwright and Chrome. All requests are intercepted."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
dist=Path(__file__).resolve().parents[1] / 'dist'
assert (dist/'index.html').is_file()
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="chrome",headless=True)
    page=b.new_page(service_workers='block')
    page.set_default_timeout(4500)
    page.route_web_socket("**/*", lambda ws: ws.close())
    errors=[]
    writes=[]
    page.on("pageerror",lambda error: errors.append(str(error)))
    def route(rt):
        req=rt.request
        path=urlsplit(req.url).path
        if req.resource_type=='document':
            return rt.fulfill(path=dist/'index.html',content_type='text/html')
        if path.startswith('/assets/'):
            file=(dist/path[1:]).resolve()
            if file.is_relative_to(dist) and file.is_file():
                return rt.fulfill(path=file,content_type='application/javascript' if file.suffix=='.js' else 'text/css')
        if req.method not in ('GET','OPTIONS'):
            writes.append(path)
        body={'robotId':'mock','state':'idle','coreStatus':'ok','status':'ok','models':[],'items':[],'rows':[],'total':0,'stations':[],'mapVersion':1,'cameras':[dict(id=f'cam0{i}',kind='inspection',enabled=True) for i in range(1,9)]}
        if 'recording' in path: body=None
        return rt.fulfill(json=dict(code='OK',data=body))
    page.route('**/*',route)
    page.goto('http://localhost:39781/detect')
    def go(path):
        page.locator(f'a[href*="/{path}"]').first.click()
        page.wait_for_timeout(450)
    try:
        name=page.locator('.detection-page input[maxlength="80"]')
        name.fill('离线复核128')
        page.get_by_role('button',name='清空',exact=True).click()
        go('capture')
        capture=page.locator('input[maxlength="40"]')
        capture.fill('巡检采集A')
        go('tasks')
        page.get_by_role('tab',name='运行数据').click()
        go('detect')
        assert name.input_value()=='离线复核128'
        go('tasks')
        assert 'tab=runs' in page.url,page.url
        go('capture')
        assert capture.input_value()=='巡检采集A'
        page.reload()
        assert capture.input_value()=='巡检采集A'
        go('detect')
        assert name.input_value()=='离线复核128'
        assert '已选 0 路' in page.locator('body').inner_text()
        go("settings")
        page.get_by_role('tab',name='云端接入').click()
        go("devices")
        page.get_by_role('tab',name='移动底盘').click()
        go("settings")
        assert 'tab=cloud' in page.url
        go("devices")
        assert 'tab=agv' in page.url
        for path in ['alerts','home','cam','chassis','detect']:
            go(path)
        assert page.locator('.sidebar-nav').get_by_role('link', name='底盘循迹').count() == 0
        page.goto('http://localhost:39781/track?source=legacy')
        page.wait_for_url('**/devices?source=legacy&tab=agv')
        assert page.locator('.hub-tabs').get_by_role('tab', name='移动底盘').get_attribute('aria-selected') == 'true'
        print('all links',errors[:5],writes[:6])
        for i in range(30):
            for path in ['capture','cam','settings','detect']:
                page.locator(f'a[href^="/{path}"]').first.click()
                page.wait_for_timeout(340)
            if i%10==9: print(i+1,'cycles',len(errors),len(writes),page.evaluate('performance.memory.usedJSHeapSize'))
        assert name.input_value()=='离线复核128'
        assert not errors, errors[:5]
        assert not writes, writes[:8]
    finally:

        b.close()
