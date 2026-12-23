"""Actual bundled personal/feedback UI, static local fixtures; no hosted writes."""
import os,sys,base64,importlib.util
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('themes',Path(__file__).with_name('theme-browser.py'))
theme=importlib.util.module_from_spec(spec);spec.loader.exec_module(theme)
expect.set_options(timeout=15000)
qa=theme.qa
def run(browser,label):
 c=browser.new_context(viewport={'width':360,'height':800});c.route('**/*',theme.static_route);p=c.new_page();p.goto(theme.BASE+'/test-v3/')
 p.locator('#firstName').fill('QA');p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click()
 p.locator('nav').get_by_role('button',name='Главная',exact=True).click()
 for w,h in [(360,800),(390,844),(430,932),(1366,900)]:
  p.set_viewport_size({'width':w,'height':h})
  p.get_by_role('button',name='+ Добавить направление',exact=True).click()
  p.once('dialog',lambda d:d.dismiss());p.locator('#catalogDialog').get_by_role('button',name='+ Своё направление').click()
  assert p.locator('#catalogDialog').evaluate('el=>el.open')
  p.once('dialog',lambda d:d.accept('QA Профессия '+str(w)));p.locator('#catalogDialog').get_by_role('button',name='+ Своё направление').click()
  assert not p.locator('#catalogDialog').evaluate('el=>el.open')
  p.locator('nav').get_by_role('button',name='История',exact=True).click();expect(p.locator('#history')).to_be_visible()
  p.locator('nav').get_by_role('button',name='Работа',exact=True).click();expect(p.locator('#day')).to_be_visible()
  p.locator('nav').get_by_role('button',name='Главная',exact=True).click()
  print('PASS',label,w,h,'cancel, create custom profession and real navigation taps',flush=True)
 c.close()
def feedback(browser):
 db=qa.DB()
 try:
  api=qa.BrowserAPI(db);c,p=qa.context(browser,api);p.goto(qa.BASE+'/feedback.html')
  f=p.locator('#feedback-image');warn=p.locator('#feedback-status');consent=p.locator('#image-confirm')
  png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN4kAAAAASUVORK5CYII=')
  f.set_input_files({'name':'bad.txt','mimeType':'text/plain','buffer':b'bad'})
  expect(warn).to_contain_text('Прикрепи PNG')
  f.set_input_files({'name':'ok.png','mimeType':'image/png','buffer':png});expect(warn).to_have_text('');expect(consent).not_to_be_checked()
  consent.check();f.set_input_files({'name':'ok2.png','mimeType':'image/png','buffer':png});expect(consent).not_to_be_checked()
  f.set_input_files({'name':'large.png','mimeType':'image/png','buffer':b'x'*(5*1024*1024+1)});expect(warn).to_contain_text('Прикрепи PNG')
  f.set_input_files([]);expect(warn).to_have_text('');expect(consent).to_be_hidden()
  print('PASS invalid mime, valid replacement, reset consent, oversize file and removal',flush=True);c.close()
 finally:db.close()
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:run(b,'Chromium');feedback(b)
 try:
  with pw.webkit.launch() as b:run(b,'WebKit')
 except Exception as e:
  if 'Executable doesn\'t exist' in str(e):print('BLOCKED WebKit executable not installed',flush=True)
  else:raise
