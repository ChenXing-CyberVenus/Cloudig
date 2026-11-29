import {readFileSync} from 'node:fs';
const vendor=n=>readFileSync(new URL('../bookmarklets/vendor/osis-chatgpt-'+n+'.js',import.meta.url),'utf8');
export function pageCardsSource(withFileActions){
  return vendor('page-cards')
    .replace('/*__OSIS_INLINE_CARD_ACTION__*/',()=>withFileActions?',fileAction:'+vendor('card-action'):'');
}
