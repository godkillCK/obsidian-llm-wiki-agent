import type {AgentTool} from "@earendil-works/pi-agent-core";
import {Type} from "@sinclair/typebox";
import {type Skill,type SkillCatalog,type SkillStore,readSkillReference} from "./skills";
import {checkAbort} from "./vault";

/** Progressive disclosure: only the catalog is sent up front in auto mode. */
export function skillTools(catalog:SkillCatalog,selected?:Skill,store?:SkillStore):AgentTool<any>[] {
  const active=new Map<string,Skill>(selected?[[selected.name,selected]]:[]);
  const tools:AgentTool<any>[]=[];
  if(!selected){
    tools.push({
      name:"load_skill",label:"加载 Skill",
      description:"Load the Markdown instructions of an exact Skill name from the catalog. This cannot grant write access; auto mode is always read-only.",
      parameters:Type.Object({name:Type.String({minLength:1,maxLength:64})}),
      execute:async(_id,args,signal)=>{
        checkAbort(signal);
        const skill=catalog.skills.find(s=>s.name===args.name);
        if(!skill)throw new Error("未知 Skill，请选择目录中的名称");
        active.set(skill.name,skill);
        return {content:[{type:"text",text:JSON.stringify({name:skill.name,path:skill.path,instructions:skill.body,permission:"read-only",note:"当前为自动选择模式，无写权限；只能使用实际提供的工具。"})}],details:undefined};
      },
    });
  }
  if(store)tools.push({
    name:"read_skill_reference",label:"读取 Skill 引用",
    description:"Read a Markdown reference under references/ of the selected or previously loaded Skill; cannot read other directories or execute scripts.",
    parameters:Type.Object({name:Type.String({minLength:1,maxLength:64}),path:Type.String({minLength:1,maxLength:240})}),
    execute:async(_id,args,signal)=>{
      const skill=active.get(args.name);
      if(!skill)throw new Error("先选择或加载该 Skill");
      const result=await readSkillReference(store,skill,args.path,signal);
      return {content:[{type:"text",text:JSON.stringify(result)}],details:undefined};
    },
  });
  return tools;
}
