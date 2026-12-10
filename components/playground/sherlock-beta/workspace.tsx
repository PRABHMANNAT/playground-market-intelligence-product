"use client"

import Link from "next/link"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { ArrowUp, Bookmark, CalendarDays, ExternalLink, History, Plus, ScanLine, Search, Square } from "lucide-react"
import { ScanPress } from "../founder-demo/scan-press"
import shell from "../founder-demo/sherlock-recruitment.module.css"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { signInHref } from "@/lib/playground/routes"
import { visibleEvents } from "@/lib/sherlock-beta/visible-events"
import { errorText, sherlockApi, sherlockFetch } from "@/lib/sherlock-beta/http"
import { demoSherlockFetch } from "@/lib/sherlock-beta/browser-demo"
import { defaultResultView, readResultRefinement, refineResults, updateResultView, type ResultView } from "@/lib/sherlock-beta/refinements"
import { safeUrl, type Conversation, type Profile, type Result, type SearchSnapshot } from "@/lib/sherlock-beta/contracts"
import styles from "./workspace.module.css"

const blank:SearchSnapshot={job:null,messages:[],results:[]}
const suggestions=["Find potential pilot customers in Sydney","Find a specialist who can help validate pricing","Find a GTM advisor for my industry"]
const format=(count:number)=>count.toLocaleString("en-AU")
type Access="ready"|"signin"|"setup"
type ChatRefinements = { view: ResultView; messages: SearchSnapshot["messages"] }

export function SherlockWorkspace({access,demo=false}:{access:Access;demo?:boolean}) {
  const request=demo?demoSherlockFetch:sherlockFetch
  const interactive=demo||access==="ready"
  const [conversations,setConversations]=useState<Conversation[]>([])
  const [conversation,setConversation]=useState<string|null>(null)
  const [snapshot,setSnapshot]=useState(blank)
  const [draft,setDraft]=useState("")
  const [sending,setSending]=useState(false)
  const [problem,setProblem]=useState("")
  const [history,setHistory]=useState(false)
  const [pastSearches,setPastSearches]=useState<Array<{id:string;prompt:string}>>([])
  const [pastId,setPastId]=useState("")
  const [rename,setRename]=useState(false)
  const [title,setTitle]=useState("")
  const [comprehensive,setComprehensive]=useState(true)
  const [mobile,setMobile]=useState<"brief"|"scan">("brief")
  const [refinements,setRefinements]=useState<Record<string, ChatRefinements>>({})
  const [pageSize,setPageSize]=useState(24)
  const [detail,setDetail]=useState<Result|null>(null)
  const [detailError,setDetailError]=useState("")
  const [call,setCall]=useState<null|{profiles:string[];mode:"specific"|"flexible"}>(null)
  const [confirmation,setConfirmation]=useState("")
  const [savedBusy,setSavedBusy]=useState("")
  const [preferred,setPreferred]=useState<string[]>([])
  const stream=useRef<EventSource|null>(null)
  const log=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const pendingKey=useRef<{prompt:string;key:string}|null>(null)
  const active=snapshot.job?.state==="queued" || snapshot.job?.state==="running"
  const jobId=snapshot.job?.id
  const refinement=jobId ? refinements[jobId] : undefined
  const view=refinement?.view ?? defaultResultView
  const visible=refineResults(snapshot.results,view)
  const narrowed=Object.keys(view.filters).length>0
  const canRefine=Boolean(jobId && !active && (snapshot.job?.state==="complete" || snapshot.results.length>0))
  useEffect(()=>{
    if(!interactive) return
    request<Conversation[]>("/conversations").then(items=>{
      setConversations(items)
      const query=new URLSearchParams(window.location.search)
      const requested=query.get("conversation")
      const search=query.get("search")
      const match=items.find(item=>item.id===requested)
      const initial=match??items[0]
      if(match&&search){setPastId(search);setMobile("scan")}
      if(initial)setConversation(initial.id)
      if(query.get("prompt"))setDraft(query.get("prompt")!.slice(0,1200))
    }).catch(error=>setProblem(errorText(error)))
  },[interactive,request])
  useEffect(()=>{
    if(!conversation) return
    let ignore=false
    function update(value:SearchSnapshot){
      if(ignore) return
      setSnapshot(value)
      if(value.job && !["queued","running"].includes(value.job.state)) stream.current?.close()
    }
    const path=pastId?"/searches/"+conversation+"/"+pastId:"/conversations/"+conversation
    request<SearchSnapshot>(path).then(update).catch(error=>{if(!ignore)setProblem(errorText(error))})
    return ()=>{ignore=true}
  },[conversation,pastId,request])
  useEffect(()=>{
    if(!history || !conversation) return
    let ignore=false
    request<Array<{id:string;prompt:string}>>("/history/"+conversation).then(items=>{if(!ignore)setPastSearches(items)})
      .catch(error=>{if(!ignore)setProblem(errorText(error))})
    return ()=>{ignore=true}
  },[history,conversation,request])
  useEffect(()=>{
    if(!active || !conversation || pastId) return
    if(demo){
      const timer=setInterval(()=>request<SearchSnapshot>("/conversations/"+conversation)
        .then(value=>setSnapshot(current=>current.job?.id===value.job?.id?value:current))
        .catch(error=>setProblem(errorText(error))),240)
      return ()=>clearInterval(timer)
    }
    return visibleEvents(sherlockApi+"/events/"+conversation,
      event=>setSnapshot(JSON.parse(event.data)),source=>{stream.current=source})
  },[active,conversation,pastId,demo,request])
  useEffect(()=>{
    const pane=log.current
    if(pane) pane.scrollTop=pane.scrollHeight
  },[snapshot.messages.length,refinement?.messages.length,mobile])
  async function refresh(id:string) {
    setSnapshot(await request<SearchSnapshot>("/conversations/"+id))
    setConversations(await request<Conversation[]>("/conversations"))
  }
  async function send(event:FormEvent){
    event.preventDefault()
    const prompt=draft.trim()
    if(!prompt || sending || active) return
    setProblem("");setConfirmation("")
    const change=canRefine ? readResultRefinement(prompt) : null
    if (jobId && change) {
      const nextView=updateResultView(view,change)
      const count=refineResults(snapshot.results,nextView).length
      const reply=change.type==="sort"
        ? (change.sort==="name" ? "Sorted by name." : "Sorted by relevance.")
        : change.type==="reset"
          ? `Showing all ${count} results again.`
          : count
            ? `Showing ${count} of ${snapshot.results.length} results.`
            : "None of these results match. Say “Show all results” to clear your refinements."
      setRefinements(current=>{
        const messages=current[jobId]?.messages ?? []
        return {...current,[jobId]:{view:nextView,messages:[...messages,
          {seq:messages.length,role:"founder",body:prompt},
          {seq:messages.length+1,role:"sherlock",body:reply},
        ]}}
      })
      setDraft("");setPageSize(24)
      return
    }
    setSending(true)
    if(pendingKey.current?.prompt!==prompt) pendingKey.current={prompt,key:crypto.randomUUID()}
    try{
      const job=await request<{conversation:string}>("/search",{conversation,prompt,comprehensive,requestKey:pendingKey.current.key})
      setConversation(job.conversation);setDraft("");pendingKey.current=null;setPreferred([]);setPastId("");setPageSize(24);setMobile("scan")
      await refresh(job.conversation)
    }catch(error){setProblem(errorText(error))}
    finally{setSending(false)}
  }
  function openConversation(id:string|null){
    stream.current?.close();setConversation(id);setSnapshot(blank);setHistory(false);setDraft("")
    setProblem("");setPreferred([]);setPastId("");setPastSearches([]);setPageSize(24);setMobile("brief")
    requestAnimationFrame(()=>input.current?.focus())
  }
  async function showSearch(id:string){
    if(!conversation)return
    try{
      const view=await request<SearchSnapshot>(id?"/searches/"+conversation+"/"+id:"/conversations/"+conversation)
      setPastId(id);setSnapshot(view);setPreferred([]);setPageSize(24);setHistory(false);setMobile("scan")
    }catch(error){setProblem(errorText(error))}
  }
  async function cancel(){
    if(!snapshot.job || !conversation) return
    try{await request("/cancel/"+snapshot.job.id,{});await refresh(conversation)}catch(error){setProblem(errorText(error))}
  }
  async function saveTitle(event:FormEvent){
    event.preventDefault()
    if(!conversation) return
    try{
      await request("/conversations/"+conversation,{title})
      setConversations(old=>old.map(item=>item.id===conversation?{...item,title}:item));setRename(false)
    }catch(error){setProblem(errorText(error))}
  }
  async function openProfile(result:Result){
    const job=snapshot.job?.id
    if(!job)return
    setDetail(result);setDetailError("")
    try{
      const value=await request<{profile:Profile;reason:string}>("/profiles/"+result.profile.id+"/"+job)
      setDetail(current=>current?.profile.id===result.profile.id?{...current,...value}:current)
    }catch(error){setDetailError(errorText(error))}
  }
  async function save(result:Result){
    if(!snapshot.job || savedBusy)return
    setSavedBusy(result.profile.id)
    try{
      await request("/saved",{job:snapshot.job.id,profile:result.profile.id,saved:!result.saved})
      setSnapshot(current=>({...current,results:current.results.map(row=>row.profile.id===result.profile.id?{...row,saved:!result.saved}:row)}))
    }catch(error){setProblem(errorText(error))}
    finally{setSavedBusy("")}
  }
  const currentTitle=conversations.find(item=>item.id===conversation)?.title
  const phase=!snapshot.job?"idle":active?"running":"complete"
  return <div className={shell.workspace} data-sherlock="" data-mobile={mobile}>
    <div className={shell.mobileTabs} role="group" aria-label="Sherlock workspace">
      <button aria-pressed={mobile==="brief"} onClick={()=>setMobile("brief")}>Conversation</button>
      <button aria-pressed={mobile==="scan"} onClick={()=>setMobile("scan")}>Results</button>
    </div>
    <div className={`${shell.layout} ${styles.searchLayout}`}>
      <section className={shell.chat} aria-labelledby="sherlock-title">
        <header className={shell.paneHead}>
          <div className={shell.chatBrand}><span className={shell.logo} aria-hidden="true"><span className={shell.logoDial}/><Search size={15}/></span>
            <div className={styles.brandCopy}><h2 id="sherlock-title">Sherlock</h2>{demo&&<small>Demo workspace</small>}</div>
          </div>
          {interactive && <div className={styles.headActions}>
            <button aria-label="Search history" aria-expanded={history} onClick={()=>setHistory(value=>!value)}><History size={16}/></button>
            <button aria-label="New conversation" disabled={sending} onClick={()=>openConversation(null)}><Plus size={17}/></button>
          </div>}
        </header>
        {history && <div className={styles.history}><strong>Conversations</strong>
          {conversations.map(item=><button key={item.id} aria-current={item.id===conversation?"true":undefined}
            onClick={()=>openConversation(item.id)}>{item.title}</button>)}
          {!conversations.length && <p>No searches yet.</p>}
          {conversation && <button onClick={()=>{setTitle(currentTitle??"");setRename(true);setHistory(false)}}>Rename conversation</button>}
          {pastSearches.length>1&&<label>Searches in this conversation
            <select className={styles.historySelect} value={pastId} onChange={event=>showSearch(event.target.value)}>
              <option value="">Latest search</option>
              {pastSearches.slice(1).map(item=><option key={item.id} value={item.id}>{item.prompt}</option>)}
            </select>
          </label>}
        </div>}
        <div className={shell.transcript} ref={log} role="log" aria-label="Sherlock conversation">
          {!interactive ? <div className={shell.welcome}>
            <h3>{access==="signin"?"Sign in to Sherlock":"Sherlock setup required"}</h3>
            <p>{access==="signin"?"Search for professionals and track your call requests in your workspace.":"Connect the workspace database to run real professional searches."}</p>
            {access==="signin"&&<Link className={styles.textLink} href={signInHref("founder","/founder/pilots")}>Sign in</Link>}
          </div> : !snapshot.messages.length ? <div className={shell.welcome}>
            <h3>Who should we look for?</h3><p>Describe the role, expertise, or location you need.</p>
            <div className={shell.starters}>{suggestions.map(suggestion=><button key={suggestion} onClick={()=>{setDraft(suggestion);input.current?.focus()}}>{suggestion}</button>)}</div>
            <Link className={styles.textLink} href={demo?"/founder/connections":"/founder/onboarding"}>{demo?"Open demo connections":"Edit startup context"}</Link>
          </div> : <ul className={styles.messages}>
            {snapshot.messages.map(message=><li key={message.seq} data-author={message.role}>
              <span className="sr-only">{message.role==="founder"?"You: ":"Sherlock: "}</span>{message.body}
            </li>)}
            {refinement?.messages.map(message=><li key={`refinement-${message.seq}`} data-author={message.role}>
              <span className="sr-only">{message.role==="founder"?"You: ":"Sherlock: "}</span>{message.body}
            </li>)}
          </ul>}
        </div>
        {interactive && <div className={shell.composer}>
          {problem && <p role="alert" className={styles.error}>{problem}</p>}
          {canRefine && !refinement && <p className={styles.refineHint} id="sherlock-refine-hint">Try “Only show people in Sydney” or “Sort by name”.</p>}
          <form onSubmit={send}><input ref={input} value={draft} onChange={event=>setDraft(event.target.value)} maxLength={1200}
            aria-label={canRefine?"Refine results or start a new search":"Who are you looking for?"}
            aria-describedby={canRefine&&!refinement?"sherlock-refine-hint":undefined}
            placeholder={canRefine?"Refine results or start a new search…":"Describe who you need…"} disabled={sending}/>
            <button aria-label="Send message" disabled={!draft.trim() || sending || active}><ArrowUp size={16}/></button></form>
          <div className={styles.composeMeta}>
            {demo?<Link href="/founder/connections">Sample profiles · Connections</Link>:
              <label><input type="checkbox" checked={comprehensive} onChange={e=>setComprehensive(e.target.checked)}/> Include public research</label>}
            {active && <button onClick={cancel}><Square size={11}/> Cancel</button>}
          </div>
        </div>}
      </section>
      <section className={shell.preview} data-state={phase} aria-label="Professional search results">
        <header className={shell.explorerHead}>
          <div className={shell.explorerTop}><ScanLine size={16} aria-hidden="true"/> Professional search</div>
          <div className={shell.heroBody}>
            <div className={shell.scannerTitle}><h2>{snapshot.job?<><strong>{format(visible.length)}</strong> {visible.length===1?"match":"matches"}</>:"Find the right people"}</h2>
            <p role="status">{snapshot.job?.stage ?? "Search by expertise, role and location."}</p></div>
            <div className={shell.pressArt}><ScanPress state={phase}/></div>
          </div>
        </header>
        {snapshot.job && <>
          <div className={`${shell.explorerList} ${styles.resultList}`}>
            <ul>{visible.slice(0,pageSize).map(result=><li key={result.profile.id} className={shell.personRow}>
              <button type="button" onClick={()=>openProfile(result)} className={shell.personButton}>
                <span className={styles.initials} aria-hidden="true">{result.profile.name.split(/\s+/).slice(0,2).map(name=>name[0]).join("")}</span>
                <span><strong>{result.profile.name}</strong><small>{[result.profile.role,result.profile.organization,result.profile.location].filter(Boolean).join(" · ")}</small><em>{result.reason}</em></span>
              </button>
              <button className={shell.callAction} onClick={()=>{setConfirmation("");setCall({profiles:[result.profile.id],mode:"specific"})}}>Request call</button>
              <button className={shell.bookmark} aria-label={result.saved?"Remove saved profile":"Save profile"} aria-pressed={result.saved}
                disabled={savedBusy===result.profile.id} onClick={()=>save(result)}><Bookmark size={16} /></button>
            </li>)}</ul>
            {!visible.length && <p className={shell.noMatches}>{active?"Checking for suitable profiles…":narrowed?"No results match your refinements.":"No matches for these criteria."}</p>}
            {visible.length>pageSize && <button className={styles.more} onClick={()=>setPageSize(size=>size+24)}>Show more</button>}
          </div>
          {snapshot.results.length>0 && <footer className={`${shell.explorerFoot} ${styles.resultsFooter}`}>
            {narrowed && <span>{format(visible.length)} of {format(snapshot.results.length)} results</span>}
            <button className={styles.more} onClick={()=>{setConfirmation("");setCall({profiles:preferred,mode:"flexible"})}}>Request flexible match</button>
          </footer>}
        </>}
      </section>
    </div>
    <Dialog open={Boolean(detail)} onOpenChange={open=>{if(!open)setDetail(null)}}>
      <DialogContent className={styles.dialog}>
        <DialogTitle>{detail?.profile.name}</DialogTitle>
        <DialogDescription>{[detail?.profile.role,detail?.profile.organization,detail?.profile.location].filter(Boolean).join(" · ")}</DialogDescription>
        {detail && <>
          <p>{detail.reason}</p>
          {detail.profile.summary && <p>{detail.profile.summary}</p>}
          <p>{detail.profile.availability==="available"?"Availability confirmed":"Availability pending"}</p>
          {detail.profile.verified_at && <p>Evidence captured {new Date(detail.profile.verified_at).toLocaleDateString()}</p>}
          {detailError && <p role="alert">{detailError}</p>}
          <div className={styles.links}>
            {detail.profile.pg_sherlock_sources?.filter(source=>source.url&&safeUrl(source.url)).map(source=><a key={source.url} href={source.url!} target="_blank" rel="noreferrer">{new URL(source.url!).hostname} <ExternalLink size={13}/></a>)}
            {detail.profile.website && safeUrl(detail.profile.website) && !detail.profile.pg_sherlock_sources?.some(source=>source.url===detail.profile.website) && <a href={detail.profile.website} target="_blank" rel="noreferrer">Professional website <ExternalLink size={13}/></a>}
            {detail.profile.linkedin && safeUrl(detail.profile.linkedin) && <a href={detail.profile.linkedin} target="_blank" rel="noreferrer">View LinkedIn <ExternalLink size={13}/></a>}
          </div>
          <button className={styles.action} onClick={()=>{setCall({profiles:[detail.profile.id],mode:"specific"});setDetail(null)}}>Request a call</button>
          <label><input type="checkbox" checked={preferred.includes(detail.profile.id)} disabled={preferred.length>=7&&!preferred.includes(detail.profile.id)}
            onChange={event=>setPreferred(ids=>event.target.checked?[...ids,detail.profile.id]:ids.filter(id=>id!==detail.profile.id))}/> Prefer for flexible matching</label>
        </>}
      </DialogContent>
    </Dialog>
    <Dialog open={Boolean(call)||Boolean(confirmation)} onOpenChange={open=>{if(!open){setCall(null);setConfirmation("")}}}>
      <DialogContent className={styles.dialog}>
        <DialogTitle>{confirmation?"Request received":"Request a conversation"}</DialogTitle>
        <DialogDescription>{confirmation || "Share your preferences so Playground can check availability."}</DialogDescription>
        {call && snapshot.job && <RequestForm job={snapshot.job.id} profiles={call.profiles} mode={call.mode} demo={demo} onSent={()=>{
          setCall(null);setConfirmation(demo?"Your demo call request is ready to review in Connections.":"Your request has been received. We’ll check availability and notify you when your conversation is confirmed.")
        }}/>}
        {confirmation && <Link className={styles.textLink} href={demo?"/founder/connections#connection-requests":"/founder#calendar"}><CalendarDays size={16}/> {demo?"View demo requests":"View your calendar"}</Link>}
      </DialogContent>
    </Dialog>
    <Dialog open={rename} onOpenChange={setRename}>
      <DialogContent className={styles.dialog}><DialogTitle>Rename conversation</DialogTitle>
        <DialogDescription>Choose a title you’ll recognise in search history.</DialogDescription>
        <form className={styles.form} onSubmit={saveTitle}><label>Conversation title<input required maxLength={100} value={title} onChange={e=>setTitle(e.target.value)}/></label>
          <button className={styles.action}>Save title</button></form>
      </DialogContent>
    </Dialog>
  </div>
}

export function RequestForm({job,profiles,mode,onSent,demo=false}:{job?:string;profiles:string[];mode:"specific"|"flexible";onSent:()=>void;demo?:boolean}){
  const request=demo?demoSherlockFetch:sherlockFetch
  const [busy,setBusy]=useState(false),[problem,setProblem]=useState("")
  const requestKey=useRef("")
  async function send(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(busy)return
    const data=new FormData(event.currentTarget)
    requestKey.current ||= crypto.randomUUID()
    setProblem("");setBusy(true)
    try{
      await request(job?"/calls":"/connection-call",{...Object.fromEntries(data),job,profiles,mode:job?data.get("mode"):"specific",
        requestKey:requestKey.current,alternatives:data.has("alternatives")})
      onSent()
    }catch(error){setProblem(errorText(error))}
    finally{setBusy(false)}
  }
  return <form className={styles.form} onSubmit={send}>
    {job && <label>Matching preference<select name="mode" defaultValue={mode}>
      {profiles.length>0 && <option value="specific">Only selected professionals</option>}<option value="flexible">Find a suitable match</option>
    </select></label>}
    <label>Purpose<input name="purpose" required maxLength={300}/></label>
    <label>Topics<textarea name="topics" required rows={2} maxLength={1200}/></label>
    <label>Preferred dates and times<input name="preferences" required maxLength={1000}/></label>
    <div className={styles.formRow}><label>Timezone<input name="timezone" required defaultValue={Intl.DateTimeFormat().resolvedOptions().timeZone}/></label>
      <label>Duration<select name="duration" defaultValue="30"><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="45">45 minutes</option><option value="60">60 minutes</option></select></label></div>
    <label>Additional instructions <textarea name="instructions" rows={2} maxLength={1200}/></label>
    <label><input name="alternatives" type="checkbox" defaultChecked={profiles.length!==1}/> Suggest alternatives if needed</label>
    {problem && <p role="alert" className={styles.error}>{problem}</p>}
    <button className={styles.action} disabled={busy}>{busy?"Sending…":"Send request"}</button>
  </form>
}
