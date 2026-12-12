import {test} from 'node:test';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';

const web = new URL('../web/', import.meta.url);
const read = file => readFileSync(new URL(file,web),'utf8');

test('both web modes omit voice controls and microphone or recognition APIs',()=>{
  const forbidden = /SpeechRecognition|webkitSpeech|getUserMedia|MediaRecorder|microphone|голосов(?:ой|ого|ому|ым|ом|ая|ые)|диктовк|распознаван(?:ие|ия) речи|🎙|🎤|id\s*=\s*["']speech["']/iu;
  for (const file of readdirSync(web).filter(name=>/\.(?:js|html|css)$/u.test(name))) {
    assert.doesNotMatch(read(file),forbidden,file);
  }
  assert.match(read('index.html'),/<textarea\b[^>]*\bid="comment"/u);
  const crew = read('crew-dashboard.js');
  assert.match(crew,/label\('Комментарий к объекту',body\)/u);
  assert.match(crew,/Комментарий \(необязательно\)/u);
});
