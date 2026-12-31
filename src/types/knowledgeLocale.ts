import type { EntityRef } from '../knowledge/catalog.js'
export type KnowledgeInput = {
  ref: EntityRef
  language: 'zh-rCN'|'zh-rTW'|'ko-KR'|'en'
  name:string
  lines:string[]
}
export type Reading = {
  title:string
  sections:{ heading:string; format:'text'|'list'|'table'; rows:{index:number;label:string;text:string}[] }[]
}
export type LocaleReply = {data:Reading;cached:boolean}|{error:'unavailable'|'invalid'|'missing'|'failed'}
export type LocaleMode='cache'|'generate'|'refresh'
