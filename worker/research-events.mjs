const identifier=/^[a-zA-Z0-9_-]{1,80}$/;
const validId=value=>typeof value==='string' && identifier.test(value);
const finishStatus=new Set(['completed','incomplete','stopped','failed']);

function eventPayload(value) {
  const {id,type,runId,experimentId,experimentName,completed,total,status,pendingFaceReview=false}=value ?? {};
  if (!validId(id) || !validId(runId) ||
      !Number.isSafeInteger(completed) || !Number.isSafeInteger(total) || completed<0 || completed>total ||
      typeof pendingFaceReview!=='boolean') return null;
  if (type==='run.started' && status==='running') return {id,type,runId,completed,total,status};
  if (!finishStatus.has(status)) return null;
  if (type==='run.finished') return {id,type,runId,completed,total,status,pendingFaceReview};
  if (type==='experiment.finished' && validId(experimentId) &&
      typeof experimentName==='string' && experimentName.length>=1 && experimentName.length<=120) {
    return {id,type,runId,experimentId,experimentName,completed,total,status,pendingFaceReview};
  }
  return null;
}

async function writeEvents(db,request,json) {
  const {events}=await request.json() ?? {};
  if (!Array.isArray(events) || !events.length || events.length>50) {
    return json({error:'Send between 1 and 50 events.'},400);
  }
  const normalized=events.map(eventPayload);
  if (normalized.some(event=>!event)) return json({error:'Invalid experiment event.'},400);
  await db.batch(normalized.map(({id,...value})=>db.prepare(
    'INSERT INTO research_events (client_id,event_json) VALUES (?,?) ON CONFLICT(client_id) DO NOTHING'
  ).bind(id,JSON.stringify(value))));
  return json({accepted:normalized.length});
}

async function readEvents(db,after=null) {
  const sql=after===null?
    'SELECT sequence,created_at,event_json FROM research_events ORDER BY sequence DESC LIMIT 50':
    'SELECT sequence,created_at,event_json FROM research_events WHERE sequence > ? ORDER BY sequence LIMIT 100';
  const statement=db.prepare(sql);
  const {results}=after===null?await statement.all():await statement.bind(after).all();
  const events=results.map(row=>({sequence:row.sequence,createdAt:row.created_at,...JSON.parse(row.event_json)}));
  return after===null?events.reverse():events;
}

function streamEvents(db,after,signal) {
  const encode=new TextEncoder();
  let cancelled=false,timer,resolveWait;
  const body=new ReadableStream({
    async start(controller) {
      const until=Date.now()+24500;
      let cursor=after;
      try {
        controller.enqueue(encode.encode('retry: 2000\n: connected\n\n'));
        while (!cancelled && !signal.aborted && Date.now()<until) {
          const events=await readEvents(db,cursor);
          if (cancelled || signal.aborted) break;
          if (events.length) {
            for (const event of events) {
              controller.enqueue(encode.encode('id: '+event.sequence+'\nevent: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n'));
            }
            cursor=events.at(-1).sequence;
          }
          if (events.length<100) await new Promise(resolve=>{resolveWait=resolve;timer=setTimeout(resolve,2300)});
        }
        if (!cancelled) controller.close();
      } catch (error) {
        if (!cancelled) controller.error(error);
      }
    },
    cancel() {
      cancelled=true;
      clearTimeout(timer);
      resolveWait?.();
    },
  });
  return new Response(body,{
    headers:{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'},
  });
}

export async function researchEvents(request,db,url,json) {
  if (request.method==='POST') return writeEvents(db,request,json);
  if (request.method!=='GET') return json({error:'Unsupported method.'},405);
  const raw=request.headers.get('Last-Event-ID') || url.searchParams.get('after');
  const after=raw===null?null:Number(raw);
  if (after!==null && (!/^\d+$/.test(raw) || !Number.isSafeInteger(after))) {
    return json({error:'The event cursor must be a nonnegative integer.'},400);
  }
  if (request.headers.get('Accept')?.includes('text/event-stream')) {
    const latest=after===null?(await readEvents(db)).at(-1)?.sequence ?? 0:after;
    return streamEvents(db,latest,request.signal);
  }
  return json({events:await readEvents(db,after)});
}
