import { searchEvents } from "@/lib/sherlock-beta/events"
import { localFounder, localLanding, saveLocalContext } from "@/lib/sherlock-beta/local-founder"
import { timingSafeEqual } from "node:crypto"
import { z } from "zod"
import { ApiError, checked, database, founder, operator, startupContext } from "@/lib/sherlock-beta/db"
import { callSchema, contextSchema, searchSchema, transitionSchema, uuid, type Profile, type SearchSnapshot } from "@/lib/sherlock-beta/contracts"
import { criteriaFor } from "@/lib/sherlock-beta/matching"
import { sherlockConfig } from "@/lib/sherlock-beta/config"
import { runResearchJob, workerEnabled } from "@/lib/sherlock-beta/worker"
import { assertConnectionProfile, connectionAlternatives, connectionWorkspace } from "@/lib/sherlock-beta/connections"

export const runtime = "nodejs"
export const maxDuration = 60
type Route = { params: Promise<{ resource: string[] }> }
const profileFields = "id,name,role,organization,location,industry,expertise,summary,website,linkedin,photo,availability,verified_at"
const resultFields = `reason,score,profile:pg_sherlock_profiles!inner(${profileFields},permission)`
const titles = z.object({ title:z.string().trim().min(1).max(100) })
const response = (value: unknown, status=200) => Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}})
function failed(error: unknown) {
  if (error instanceof ApiError) return response({error:error.message},error.status)
  if (error instanceof z.ZodError) return response({error:error.issues[0]?.message ?? "Check the submitted information."},400)
  if (error instanceof SyntaxError) return response({error:"Invalid JSON request."},400)
  console.error("sherlock_api_failure", { error: error instanceof Error ? error.name : "unknown" })
  return response({error:"Sherlock couldn’t complete that request."},500)
}
async function body(request: Request) {
  if (Number(request.headers.get("content-length")) > 20000) throw new ApiError(413,"This request is too large.")
  const raw=await request.text()
  if(raw.length>20000) throw new ApiError(413,"This request is too large.")
  return JSON.parse(raw)
}
function parseContext(input: unknown) {
  const value = z.object({data:contextSchema,completed:z.boolean()}).parse(input)
  if (value.completed && (!value.data.founderName || !value.data.startupName || !value.data.description))
    throw new ApiError(400,"Add your name, startup name and product description to complete setup.")
  return value
}
function sameOrigin(request: Request) {
  const origin = request.headers.get("origin")
  if (origin && origin !== new URL(request.url).origin) throw new ApiError(403,"Invalid request origin.")
}
function workerAuthorised(request:Request) {
  const secret=process.env.SHERLOCK_WORKER_SECRET
  const token=request.headers.get("authorization")
  if (!secret || !token) return false
  const a=Buffer.from(token), b=Buffer.from("Bearer "+secret)
  return a.length===b.length && timingSafeEqual(a,b)
}
async function ownedConversation(owner: string,id: string) {
  const row=checked(await database().from("pg_sherlock_conversations").select("id").eq("id",id).eq("owner",owner).maybeSingle())
  if (!row) throw new ApiError(404,"This conversation is unavailable.")
  return row
}
async function snapshot(owner:string,id:string,jobId?:string):Promise<SearchSnapshot> {
  await ownedConversation(owner,id)
  const db=database()
  let jobQuery=db.from("pg_sherlock_jobs").select("id,state,stage,conversation").eq("owner",owner).eq("conversation",id)
  if(jobId) jobQuery=jobQuery.eq("id",jobId)
  const [jobResponse,messageResponse,savedResponse]=await Promise.all([
    jobQuery.order("created_at",{ascending:false}).limit(1).maybeSingle<NonNullable<SearchSnapshot["job"]>>(),
    db.from("pg_sherlock_messages").select("seq,role,body").eq("conversation",id).order("seq",{ascending:false}).limit(80),
    db.from("pg_sherlock_saved").select("profile").eq("owner",owner).limit(1000),
  ])
  const job=checked(jobResponse)
  const messages=(checked(messageResponse)??[]).reverse()
  const saved=new Set((checked(savedResponse)??[]).map(row=>row.profile))
  const rows=job ? checked(await db.from("pg_sherlock_results").select(resultFields)
    .eq("job",job.id).eq("profile.permission","approved").order("score",{ascending:false}).order("profile").limit(100)) : []
  return {job,messages,results:(rows??[]).map(row=>{
    const {permission:_,...profile}=row.profile as unknown as Profile & {permission:string}
    return {profile,saved:saved.has(profile.id),reason:row.reason}
  })}
}
async function resultProfile(owner:string,job:string,profile:string) {
  const db=database()
  const owned=checked(await db.from("pg_sherlock_jobs").select("id").eq("id",job).eq("owner",owner).maybeSingle())
  const result=owned && checked(await db.from("pg_sherlock_results").select("reason").eq("job",job).eq("profile",profile).maybeSingle())
  const detail=result && checked(await db.from("pg_sherlock_profiles").select(profileFields+",pg_sherlock_sources(label,url,evidence)")
    .eq("id",profile).eq("permission","approved").maybeSingle())
  if(!detail) throw new ApiError(404,"This profile is unavailable.")
  return { profile:detail, reason:result.reason }
}
export async function GET(request:Request,{params}:Route) {
  try{
    const [kind,id,job]= (await params).resource
    if(kind==="context" && localLanding) {
      const account = await localFounder()
      if (!account) throw new ApiError(401,"Sign in to access your startup context.")
      return response(account.context)
    }
    if(kind==="worker"){
      if (!workerAuthorised(request)) throw new ApiError(401,"Worker authentication required.")
      return response({claimed:await runResearchJob()})
    }
    const user = kind==="ops" ? await operator() : await founder()
    const db=database()
    switch(kind){
      case "context": return response(await startupContext(user.id))
      case "connections": return response(await connectionWorkspace(user.id))
      case "conversations": return response(id ? await snapshot(user.id,uuid.parse(id)) :
        checked(await db.from("pg_sherlock_conversations").select("id,title,updated_at").eq("owner",user.id).order("updated_at",{ascending:false}).limit(50)))
      case "history": {
        await ownedConversation(user.id,uuid.parse(id))
        return response(checked(await db.from("pg_sherlock_jobs").select("id,prompt,state,created_at").eq("owner",user.id).eq("conversation",id).order("created_at",{ascending:false}).limit(80)))
      }
      case "searches": return response(await snapshot(user.id,uuid.parse(id),uuid.parse(job)))
      case "events": await ownedConversation(user.id,uuid.parse(id)); return searchEvents(request,()=>snapshot(user.id,id))
      case "profiles": return response(await resultProfile(user.id,uuid.parse(job),uuid.parse(id)))
      case "saved": return response(checked(await db.from("pg_sherlock_saved")
        .select("profile:pg_sherlock_profiles!inner(id,name,role,organization,permission)").eq("owner",user.id)
        .eq("profile.permission","approved").order("created_at",{ascending:false}).limit(50)))
      case "calendar": return response(checked(await db.from("pg_sherlock_calls")
        .select("id,purpose,preferences,timezone,status,proposed_at,pg_sherlock_meetings(starts_at,ends_at,status,meet_join_url)")
        .eq("owner",user.id).order("created_at",{ascending:false}).limit(100)))
      case "notifications": return response({
        items:checked(await db.from("pg_sherlock_notifications").select("id,request,label,read_at,created_at")
          .eq("owner",user.id).order("created_at",{ascending:false}).limit(40)),
        unread:checked(await db.from("pg_sherlock_notifications").select("id",{count:"exact",head:true}).eq("owner",user.id).is("read_at",null).then(result=>({data:result.count,error:result.error}))) ?? 0,
      })
      case "ops": {
        if (!id) return response(checked(await db.from("pg_sherlock_calls")
          .select("id,purpose,status,timezone,mode,created_at").order("created_at",{ascending:false}).limit(100)))
        const requestId=uuid.parse(id)
        const item=checked(await db.from("pg_sherlock_calls").select("*,pg_sherlock_call_candidates(profile,alternative,pg_sherlock_profiles(id,name,role,organization,location,website)),pg_sherlock_audit(from_status,to_status,actor,note,created_at),pg_sherlock_meetings(*)").eq("id",requestId).maybeSingle())
        if(!item) throw new ApiError(404,"This request is unavailable.")
        const [startup,candidates,alternatives]=await Promise.all([
          startupContext(item.owner),
          item.job ? db.from("pg_sherlock_results").select(resultFields).eq("job",item.job).eq("profile.permission","approved").order("score",{ascending:false}).limit(100).then(checked) : [],
          item.alternatives ? connectionAlternatives(item.owner) : [],
        ])
        return response({ ...item,startup:startup?.data.startupName ?? "",candidates:[...(candidates??[]),...alternatives] })
      }
      default: throw new ApiError(404,"This endpoint is unavailable.")
    }
  }catch(error){return failed(error)}
}

export async function POST(request:Request,{params}:Route) {
  try{
    sameOrigin(request)
    const [kind,id]= (await params).resource
    if(kind==="context" && localLanding) {
      const value = parseContext(await body(request))
      if (!await saveLocalContext(value)) throw new ApiError(401,"Sign in to save your startup context.")
      return response({saved:true})
    }
    if(kind==="worker"){
      if (!workerAuthorised(request)) throw new ApiError(401,"Worker authentication required.")
      return response({claimed:await runResearchJob()})
    }
    const user=kind==="ops" ? await operator() : await founder()
    const db=database()
    const data=await body(request)
    switch(kind){
      case "context": {
        const value=parseContext(data)
        checked(await db.from("pg_sherlock_context").upsert({owner:user.id,...value,updated_at:new Date().toISOString()}))
        return response({saved:true})
      }
      case "conversations": {
        const cid=uuid.parse(id); await ownedConversation(user.id,cid)
        checked(await db.from("pg_sherlock_conversations").update(titles.parse(data)).eq("id",cid).eq("owner",user.id))
        return response({saved:true})
      }
      case "search": {
        const p=searchSchema.parse(data)
        const context=await startupContext(user.id)
        let criteria=criteriaFor(p.prompt,p.location,context?.data)
        if(p.conversation && criteria.words.length<3){
          await ownedConversation(user.id,p.conversation)
          const last=checked(await db.from("pg_sherlock_jobs").select("criteria").eq("conversation",p.conversation)
            .eq("owner",user.id).order("created_at",{ascending:false}).limit(1).maybeSingle())
          if(last) criteria={...criteria,words:[...new Set([...criteria.words,...last.criteria.words])].slice(0,18),location:criteria.location || last.criteria.location}
        }
        if(!criteria.words.length) throw new ApiError(422,"What role or expertise do you need?")
        const config=sherlockConfig()
        const job=checked(await db.rpc("pg_sherlock_enqueue",{p_owner:user.id,p_conversation:p.conversation,p_key:p.requestKey,
          p_prompt:p.prompt,p_criteria:criteria,p_external:p.comprehensive && workerEnabled(),
          p_daily:config.dailySearches,p_chat:config.dailyMessages,p_cap:config.resultLimit}))
        return response({id:job.id,conversation:job.conversation,state:job.state,stage:job.stage},201)
      }
      case "cancel": return response({cancelled:checked(await db.rpc("pg_sherlock_cancel",{p_owner:user.id,p_job:uuid.parse(id)}))})
      case "saved": {
        const p=z.object({job:uuid,profile:uuid,saved:z.boolean()}).parse(data)
        if(p.saved) {
          await resultProfile(user.id,p.job,p.profile)
          checked(await db.from("pg_sherlock_saved").upsert({owner:user.id,profile:p.profile}))
        }else checked(await db.from("pg_sherlock_saved").delete().eq("owner",user.id).eq("profile",p.profile))
        return response({saved:p.saved})
      }
      case "connection-saved": {
        const p=z.object({profile:uuid,saved:z.boolean()}).parse(data)
        if(p.saved) {
          await assertConnectionProfile(user.id,p.profile)
          checked(await db.from("pg_sherlock_saved").upsert({owner:user.id,profile:p.profile}))
        } else checked(await db.from("pg_sherlock_saved").delete().eq("owner",user.id).eq("profile",p.profile))
        return response({saved:p.saved})
      }
      case "connection-call": {
        const p=callSchema.omit({job:true}).extend({profiles:z.tuple([uuid]),mode:z.literal("specific")}).parse(data)
        await assertConnectionProfile(user.id,p.profiles[0])
        const job=checked(await db.rpc("pg_connections_profile_job",{p_owner:user.id,p_profile:p.profiles[0]}))
        const item=checked(await db.rpc("pg_sherlock_request",{
          p_owner:user.id,p_job:job,p_key:p.requestKey,p_data:{...p,source:"connections"},p_profiles:p.profiles}))
        return response({id:item.id,status:item.status},201)
      }
      case "connection-change": {
        const p=z.object({action:z.enum(["cancel","reschedule"]),preferences:z.string().trim().max(1000).default("")}).parse(data)
        if (p.action==="reschedule" && !p.preferences) throw new ApiError(400,"Enter some preferred dates or times.")
        return response({saved:checked(await db.rpc("pg_connections_change",{
          p_owner:user.id,p_id:uuid.parse(id),p_action:p.action,p_preferences:p.preferences}))})
      }
      case "calls": {
        const p=callSchema.parse(data)
        const item=checked(await db.rpc("pg_sherlock_request",{p_owner:user.id,p_job:p.job,p_key:p.requestKey,p_data:p,p_profiles:p.profiles}))
        return response({id:item.id,status:item.status},201)
      }
      case "notifications": {
        const notice=uuid.parse(id)
        checked(await db.from("pg_sherlock_notifications").update({read_at:new Date().toISOString()}).eq("owner",user.id).eq("id",notice).is("read_at",null))
        return response({read:true})
      }
      case "ops": {
        const requestId=uuid.parse(id), change=transitionSchema.parse(data)
        if (Boolean(change.meetJoinUrl) !== Boolean(change.meetSessionId))
          throw new ApiError(400,"Supply both the existing Meet session ID and its join URL.")
        if (change.meetJoinUrl) {
          const allowed=(process.env.SHERLOCK_MEET_HOSTS ?? "playground-meet.vercel.app").split(",").map(host=>host.trim().toLowerCase())
          if (!allowed.includes(new URL(change.meetJoinUrl).hostname.toLowerCase()))
            throw new ApiError(400,"Use an approved Playground Meet host.")
        }
        return response(checked(await db.rpc("pg_sherlock_transition",{p_id:requestId,p_actor:user.id,p_expected:change.expected,p_status:change.status,p_data:change})))
      }
      default: throw new ApiError(404,"This endpoint is unavailable.")
    }
  }catch(error){return failed(error)}
}
