// Local UI routing only. This never checks an app, reads an image, or contacts a model.
const trimQuotes=text=>text
  .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g,' ')
  .replace(/\x60[^\x60\n]*\x60/g,' ')
  .replace(/«[^»\n]*»|“[^”\n]*”|"(?:[^"\\\n]|\\.)*"/gu,' ')
  .replace(/https?:\/\/\S+/gu,' ');
const visualReference=/(?:на (?:мо[её]м |этом |текущем )?экране|на (?:этом |мо[её]м )?снимке|в (?:этом|мо[её]м|открытом|текущем) окне|в окне,? котор|мо[йеё] экран|этот экран|это окно|текущ(?:ий экран|ее окно)|this (?:window|screen|screenshot)|my (?:current )?(?:window|screen)|on (?:the|my|this) screen|in the (?:current|open) window)/iu;
const askVisual=/(?:покажи|посмотри|глянь|где|видишь|помоги|проверь|найди|объясни|разбери|прочитай|ч[её] (?:там|тут|видно|на)|что (?:там|тут|видно|на)|отметь|подскажи|show|look|see|read|guide|inspect|what|where|find|check)/iu;
const explicitOp=/(?:сделай|сними|покажи|проверь|разбери|посмотри|отметь|прочитай|анализируй)\s+(?:мне\s+|этот\s+|текущий\s+|мо[йеё]\s+|одно\s+)*(?:скрин(?:шот)?|экран|окно)(?:\s|[,!?]|$)|(?:take|capture|review|read|analyse|analyze)\s+(?:the\s+|a\s+|my\s+|this\s+|one\s+)*(?:screenshot|current window|screen)(?:\b|$)/iu;
const ambiguous=/(?:где (?:же )?(?:тут|здесь|эта кнопка|кнопка)|(?:куда|что) (?:мне )?(?:тут |здесь )?(?:нажать|кликнуть)|как (?:тут|здесь) (?:включить|выбрать|открыть|сделать)|where(?:'s| is) (?:the |this )?button|where (?:should|do|can) i click|what (?:do|should) i click)/iu;
const negated=/(?:не\s+(?:снимай|захватывай|анализируй|смотри|посмотри|читай|читай с|отправляй|делай снимок|делай скрин)|без (?:снимка|скриншота|захвата)|don't\s+(?:look|capture|send|record|take|read)|without (?:an? )?(?:screenshot|capture|screen capture))/iu;
export function deskIntent(text){
  const input=trimQuotes(String(text||'').slice(0,6000)).normalize('NFKC').replace(/\s+/gu,' ').trim();
  if(!input||negated.test(input))return 'text';
  const aboutThisWindow=visualReference.test(input);
  const instructions=/^(?:как (?:мне )?(?:сделать|снять|получить|захватить) (?:снимок|скриншот)|how (?:do|can) i (?:capture|take|make) |how to (?:capture|take|make) )/iu;
  if(!aboutThisWindow&&instructions.test(input))return 'text';
  if(explicitOp.test(input)||aboutThisWindow&&askVisual.test(input))return 'visual';
  return ambiguous.test(input)?'choice':'text';
}

