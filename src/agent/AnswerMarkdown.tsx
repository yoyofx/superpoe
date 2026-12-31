import type {Root,Element} from 'hast'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {useContext,type ReactNode} from 'react'
import type {AgentKnowledgeEvidence,OfferReport} from '@/types/agent'
import {EntityIcon,KnowledgeLinks,entryTitle,EntryName} from './KnowledgeLinks'
import {useResultText} from './resultText'

// Parse complete Markdown first so partial links and table delimiters never leak into the text.
function reveal(limit:number){
  return ()=> (tree:Root)=>{
    let remaining=limit
    function visit(parent:Root|Element){
      for(const [index,node] of parent.children.entries()){
        if(remaining<=0){parent.children.length=index;break}
        if(node.type==='element')visit(node)
        if(node.type==='text'){
          const chars=Array.from(node.value)
          if(chars.length>remaining)node.value=chars.slice(0,remaining).join('')
          remaining-=chars.length
        }
      }
    }
    visit(tree)
  }
}

export function AnswerMarkdown({text,sources,open,offers,inspect,limit}:{
  limit?:number
  text:string;sources:AgentKnowledgeEvidence[];open:(source:AgentKnowledgeEvidence)=>void
  offers?:OfferReport;inspect?:(index:number)=>void
}){
  const {itemName,lang}=useResultText()
  const ctx=useContext(KnowledgeLinks)
  const reference=(s:AgentKnowledgeEvidence,children:ReactNode)=>{
    const row=s.entity&&ctx?.catalog?.get(s.entity)
    const title=row?entryTitle(row,lang):s.title
    const name=row && typeof children==='string' && (children===row.name || children===s.title) ? <EntryName row={row} lang={lang}/> : children
    return <button type="button" className="ev-inline" title={title} onClick={()=>open(s)}>
      <EntityIcon entity={s.entity}/>{name}
    </button>
  }
  const highlight=(children:ReactNode,code=false)=>{
    if(typeof children==='string'){
      const index=offers?.candidates.findIndex((c,j)=>c.name===children||String.fromCharCode(65+j)+' · '+c.name===children)??-1
      if(index>=0&&offers&&inspect)return <button type="button" className="ev-inline" onClick={()=>inspect(index)}>
        {children===offers.candidates[index].name?'':String.fromCharCode(65+index)+' · '}{itemName(offers.candidates[index])}
      </button>
      const matches=sources.filter(s=>s.entity&&s.title===children)
      if(matches.length===1)return reference(matches[0],children)
    }
    return code?<code>{children}</code>:<strong>{children}</strong>
  }
  return <div className="poe-agent-answer ab-markdown">
    <Markdown rehypePlugins={limit===undefined?[]:[reveal(limit)]} remarkPlugins={[remarkGfm]} skipHtml urlTransform={url=>url}
      allowedElements={['p','br','strong','em','del','code','pre','blockquote','ul','ol','li','hr','h1','h2','h3','h4','h5','h6','table','thead','tbody','tr','th','td','a']}
      components={{
        a:({href,children,node})=>{
          const matches=sources.filter(s=>href===s.url||s.entity&&(href==='entity:'+s.entity.id||s.handle&&href==='entity:'+s.handle))
          const label=node?.children.map(c=>'value' in c?c.value:'').join('')
          return matches.length===1?reference(matches[0],label||matches[0].title):<span>{children}</span>
        },
        strong:({children})=>highlight(children),
        code:({children})=>highlight(children,true),
        table:({children})=><div className="ab-scroll" tabIndex={0}><table>{children}</table></div>,
      }}>{text}</Markdown>
  </div>
}
