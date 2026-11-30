export type SyncPriority = 0 | 1 | 2;
type Job<T> = {account:string;key:string;priority:SyncPriority;work:()=>Promise<T>;promise:Promise<T>;resolve:(value:T)=>void;reject:(reason:unknown)=>void};

export function createMailboxScheduler<T>(concurrency:()=>number) {
  const jobs = new Map<string,Job<T>>();
  const running = new Set<string>();
  let active = 0;
  function drain() {
    const max = Math.max(1,Math.min(4,concurrency()||1));
    while(active<max) {
      const next = [...jobs.values()].filter(job=>!running.has(job.account)).sort((a,b)=>b.priority-a.priority)[0];
      if(!next)return;
      running.add(next.account);
      active++;
      const finish=()=>{jobs.delete(next.key);running.delete(next.account);active--;drain();};
      void Promise.resolve().then(next.work).then(value=>{finish();next.resolve(value);},reason=>{finish();next.reject(reason);});
    }
  }
  return (account:string,path:string,priority:SyncPriority,work:()=>Promise<T>):Promise<T>=>{
    const key=JSON.stringify([account,path.toUpperCase()==="INBOX"?"INBOX":path]);
    const existing=jobs.get(key);
    if(existing){existing.priority=Math.max(existing.priority,priority) as SyncPriority;return existing.promise;}
    let resolve!:(value:T)=>void;
    let reject!:(reason:unknown)=>void;
    const promise=new Promise<T>((ok,fail)=>{resolve=ok;reject=fail;});
    jobs.set(key,{account,key,priority,work,promise,resolve,reject});
    drain();
    return promise;
  };
}

export function nextMailboxDelay(intervalMs:number, failures:number, fullBatch:boolean, catchupPasses:number, online:boolean):number {
  const normal=Math.max(60_000,intervalMs);
  if(!online)return normal;
  if(failures>0)return Math.min(5*60_000,Math.max(15_000,15_000*2**Math.min(failures-1,5)));
  return fullBatch&&catchupPasses<4?3000:normal;
}

export function replaceAccountSnapshot<T extends {accountId:string;receivedAt:string}>(current:readonly T[], accountId:string, next:readonly T[]):T[] {
  return [...current.filter(item=>item.accountId!==accountId),...next.filter(item=>item.accountId===accountId)].sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt));
}
