import {getLanguage} from './i18n.mjs';
const ru = Object.freeze({
  "Open chat": "Открыть чат",
  "Help with a window or answer in chat?": "Подсказать по окну или ответить текстом?",
  "Choose a window": "Выбрать окно",
  "Answer in chat": "Ответить текстом",
  "Choose a model": "Выбрать модель",
  "Window help": "Помощь по окну",
  "Continue in project": "В проект",
  "Open Relay": "Открыть Relay",
  "Close": "Закрыть",
  "Back": "Назад",
  "Window": "Окно",
  "Refresh": "Обновить",
  "Choose a PNG or JPEG": "Выбрать PNG или JPEG",
  "Use a window": "Использовать окно",
  "Vision model": "Модель для изображений",
  "API endpoint": "Адрес API",
  "Model ID": "ID модели",
  "Check": "Проверить",
  "API key, if required": "Ключ API, если нужен",
  "Preview image": "Показать снимок",
  "Stop": "Остановить",
  "Review the image": "Проверь кадр",
  "Only this image and your task will be sent to the model.": "Модель получит только этот кадр и задачу.",
  "Send to model": "Отправить модели",
  "Don't send": "Не отправлять",
  "Guide": "Подсказки",
  "New image": "Новый кадр",
  "Dismiss reply": "Скрыть ответ",
  "DeskMate actions": "Действия DeskMate",
  "DeskMate menu": "Меню DeskMate",
  "Quick question": "Быстрый вопрос",
  "Ask or speak…": "Спроси или скажи…",
  "Message": "Сообщение",
  "Turn off window help": "Отключить режим по окну",
  "Window help is on": "По окну: включено",
  "Voice input": "Голосовой ввод",
  "Stop response": "Остановить ответ",
  "Send question": "Отправить вопрос",
  "Send (Enter)": "Отправить (Enter)",
  "Load models without sending an image.": "Запросить список моделей. Кадр не отправится.",
  "Local preview": "Локальный предварительный просмотр",
  "Image sent to the model": "Кадр, который увидела модель"
});
const originalText=new WeakMap(), originalAttributes=new WeakMap();
export function localizeDesk(){
  const language=getLanguage();
  document.documentElement.lang=language;
  for(const name of ['title','aria-label','alt','placeholder']){
    for(const element of document.querySelectorAll('['+name+']')){
      const value=element.getAttribute(name);
      const keys=originalAttributes.get(element)||Object.create(null);
      if(Object.hasOwn(ru,value)){
        keys[name]=value;originalAttributes.set(element,keys);
      }
      const source=keys[name];
      if(source&&(value===source||value===ru[source]))element.setAttribute(name,language==='ru'?ru[source]:source);
    }
  }
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  for(let node; (node=walker.nextNode());){
    const value=node.textContent.trim();
    if(Object.hasOwn(ru,value))originalText.set(node,value);
    const source=originalText.get(node);
    if(source&&(value===source||value===ru[source]))node.textContent=node.textContent.replace(value,language==='ru'?ru[source]:source);
  }
}
