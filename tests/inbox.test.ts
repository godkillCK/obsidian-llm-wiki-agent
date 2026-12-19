import {expect,it,vi,afterEach} from "vitest";
import {Inbox,hostFor,type Job} from "../src/inbox";

afterEach(()=>vi.restoreAllMocks());
const path="raw/inbox/iphone/a.md";
function fixture(){
  let time=100;
  vi.spyOn(Date,"now").mockImplementation(()=>time);
  const records=new Map<string,Job>();
  const io={
    active:()=>true,read:vi.fn(async(_p:string)=>"hello"),
    load:async(hash:string)=>records.get(hash)??null,
    save:async(j:Job)=>{records.set(j.hash,{...j});},
    run:vi.fn(async(_j:Job,approve:()=>Promise<void>)=>{await approve();}),
    report:vi.fn()
  };
  return {io,records,q:new Inbox("iphone",io),tick:()=>time+=130000};
}
it("prioritizes iOS flags and fails closed",()=>{
  expect(hostFor({isIosApp:true,isMacOS:true,isPhone:true})).toBe("iphone");
  expect(hostFor({isIosApp:true,isTablet:true})).toBe("ipad");
  expect(hostFor({isAndroidApp:true})).toBe("android");
  expect(hostFor({isDesktopApp:true,isMacOS:true})).toBe("macos");
  expect(hostFor({})).toBeUndefined();
});
it("skips root, foreign platforms, unsupported formats and traversal",async()=>{
  const {q,io}=fixture();
  await q.scan(["raw/inbox/a.md","raw/inbox/ipad/a.md","raw/inbox/iphone2/a.md",path+".docx",q.root+"../a.md"]);
  expect(io.read).not.toHaveBeenCalled();
});
it("coalesces duplicate content and survives restart",async()=>{
  const {q,io,tick}=fixture();
  const files=[path,q.root+"b.md"];
  await q.scan(files);expect(io.run).not.toHaveBeenCalled();
  tick();await Promise.all([q.scan(files),q.scan(files)]);
  const reboot=new Inbox("iphone",io);
  await reboot.scan(files);tick();await reboot.scan(files);
  expect(io.run).toHaveBeenCalledTimes(1);
});
it("waits for stable content after edits",async()=>{
  const {q,io,tick}=fixture();
  await q.scan([path]);tick();io.read.mockResolvedValue("new");
  await q.scan([path]);expect(io.run).not.toHaveBeenCalled();
  tick();await q.scan([path]);expect(io.run).toHaveBeenCalledTimes(1);
});
it("stops retry after four failed calls",async()=>{
  const {q,io,tick}=fixture();
  io.run.mockRejectedValue(Error("offline"));
  for(let i=0;i<7;i++){await q.scan([path]);tick();}
  expect(io.run).toHaveBeenCalledTimes(4);
});
it("requires manual review after a partial write",async()=>{
  const {q,io,tick}=fixture();
  io.run.mockImplementationOnce(async (_,approve)=>{await approve();throw Error("stop");});
  await q.scan([path]);tick();await q.scan([path]);tick();await q.scan([path]);
  expect(io.run).toHaveBeenCalledTimes(1);
  await q.scan([path],path);expect(io.run).toHaveBeenCalledTimes(2);
});
it("resumes a synced pending item on a replacement phone",async()=>{
  const {q,io,tick}=fixture();
  await q.scan([path]);
  const phone=new Inbox("iphone",io);
  await phone.scan([path]);tick();await phone.scan([path]);
  expect(io.run).toHaveBeenCalledOnce();
});
it("does not reread finished files until invalidated",async()=>{
  const {io,tick}=fixture();
  const q=new Inbox("iphone",{...io,stamp:()=>"1"});
  await q.scan([path]);tick();await q.scan([path]);await q.scan([path]);
  io.read.mockClear();await q.scan([path]);expect(io.read).not.toHaveBeenCalled();
  q.invalidate(path);await q.scan([path]);expect(io.read).toHaveBeenCalledOnce();
});
it("does not approve a moved source",async()=>{
  const {q,io,tick,records}=fixture();
  io.run.mockImplementationOnce(async(_,approve)=>{q.invalidate(path);await approve();});
  await q.scan([path]);tick();await q.scan([path]);
  expect([...records.values()][0].state).not.toBe("done");
});
it("does not resend rejected inputs until explicit retry",async()=>{
  const {q,io,tick}=fixture();
  io.run.mockRejectedValueOnce(Error("原件请求失败 · 模型 API HTTP 400 · invalid_value"));
  for(let i=0;i<6;i++){await q.scan([path]);tick();}
  expect(io.run).toHaveBeenCalledOnce();
  await q.scan([path],path);
  expect(io.run).toHaveBeenCalledTimes(2);
});
it("retries a cached failed PDF after restart exactly once, even when the stamp is unchanged",async()=>{
  const {io,tick,records}=fixture();
  const pdf="raw/inbox/iphone/报告.pdf";
  const backend={...io,stamp:()=>"same",read:async()=>new Uint8Array([1,2,3]).buffer};
  const first=new Inbox("iphone",backend);
  io.run.mockRejectedValueOnce(Error("模型 API HTTP 400"));
  await first.scan([pdf]);tick();await first.scan([pdf]);
  expect([...records.values()][0].state).toBe("failed");
  const restarted=new Inbox("iphone",backend);
  await restarted.scan([pdf]);
  await restarted.scan([pdf],pdf);
  expect(io.run).toHaveBeenCalledTimes(2);
  expect([...records.values()][0].state).toBe("done");
  tick();await restarted.scan([pdf]);await restarted.scan([pdf],pdf);
  expect(io.run).toHaveBeenCalledTimes(2);
  expect(io.report).toHaveBeenCalledWith(pdf,expect.stringContaining("已完成"));
});
it("rechecks failure state and content before processing a batch",async()=>{
  const {io,tick,q,records}=fixture();
  io.run.mockRejectedValueOnce(Error("模型 API HTTP 400"));
  await q.scan([path]);tick();await q.scan([path]);
  const job=[...records.values()][0];
  await q.scan([path],new Map([[path,"stale"]]));
  expect(io.run).toHaveBeenCalledTimes(1);
  await q.scan([path],new Map([[path,job.hash]]));
  await q.scan([path],new Map([[path,job.hash]]));
  expect(io.run).toHaveBeenCalledTimes(2);
});
