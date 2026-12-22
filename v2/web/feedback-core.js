export const CATEGORY_LABELS={bug:'Отчёт об ошибке',improvement:'Предложить улучшение',profession:'Предложить новую профессию',review:'Оставить отзыв'};
export const STATUS_LABELS={new:'Новое',reviewing:'На рассмотрении',in_progress:'В работе',fixed:'Готово',rejected:'Отклонено'};
export const BUCKET='app-feedback-screenshots';
const MAX_BYTES=5*1024*1024;
const MAX_INPUT_PIXELS=32*1024*1024;
const MIME_TYPES=new Set(['image/png','image/jpeg','image/webp']);

export function validateFeedback(category,message,hasScreenshot,imageConsent){
 const note=message.trim();
 if(!Object.hasOwn(CATEGORY_LABELS,category))throw Error('Выбери тему.');
 if(!note||[...note].length>2000)throw Error('Введи сообщение длиной до 2000 символов.');
 if(hasScreenshot&&!imageConsent)throw Error('Подтверди, что скриншот можно отправить.');
 return note;
}

export function prepareScreenshotValidation(file){
 if(!file||!MIME_TYPES.has(file.type)||file.size<=0||file.size>MAX_BYTES)throw Error('Прикрепи PNG, JPEG или WebP размером до 5 МиБ.');
}

export async function redactMetadata(file,{decode=globalThis.createImageBitmap,makeCanvas=()=>document.createElement('canvas')}={}){
 prepareScreenshotValidation(file);
 let bitmap;
 try{bitmap=await decode(file);}catch{throw Error('Не удалось прочитать изображение.');}
 try{
  if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>MAX_INPUT_PIXELS)throw Error('Изображение слишком большое. Обрежь его и попробуй снова.');
  const canvas=makeCanvas(),scale=Math.min(1,2048/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext('2d',{alpha:false});
  if(!ctx)throw Error('Не удалось подготовить изображение.');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));
  if(!blob||blob.type!=='image/jpeg'||blob.size>MAX_BYTES)throw Error('Не удалось подготовить изображение до 5 МиБ.');
  return blob;
 }finally{bitmap.close?.();}
}

export function createFeedbackSender(client,{encode=redactMetadata,uuid=()=>crypto.randomUUID()}={}){
 let alreadyUploaded=null,running=false,uncertainText=false;
 return async ({userId,category,message,appVersion,file,imageConsent})=>{
  const note=validateFeedback(category,message,!!file,imageConsent);
  if(running)throw Error('Отзыв уже отправляется.');
  if(uncertainText)throw Error('Отправка предыдущего отзыва не подтверждена. Не отправляй тот же отзыв повторно.');
  running=true;
  try{
   let path=null;
   if(file){
    if(alreadyUploaded?.file!==file||alreadyUploaded.userId!==userId){
     const blob=await encode(file);
     const candidate=userId+'/'+uuid()+'.jpg';
     const uploaded=await client.storage.from(BUCKET).upload(candidate,blob,{contentType:'image/jpeg',upsert:false});
     if(uploaded.error)throw Error('Скриншот не загрузился. Повтори попытку или отправь отзыв без него.');
     alreadyUploaded={file,userId,path:candidate};
    }
    path=alreadyUploaded.path;
   }
   let result;
   try{result=await client.rpc('submit_app_feedback',{p_category:category,p_message:note,p_app_version:appVersion,p_screenshot_path:path});}
   catch(e){if(!path)uncertainText=true;throw Error('Сервер не подтвердил отправку отзыва.');}
   if(result.error){
    const uncertain=!result.status||result.status>=500;
    if(uncertain&&!path)uncertainText=true;
    throw Error(uncertain?'Сервер не подтвердил отправку отзыва.':'Отзыв не принят. Проверь сообщение или попробуй позже.');
   }
   alreadyUploaded=null;
   return result.data;
  }finally{running=false;}
 };
}
