import type {Workspace,WorkspaceLeaf} from "obsidian";

/** Reuse an existing conversation; new conversations get a visible main tab. */
export async function revealWikiView(workspace:Workspace,viewType:string):Promise<WorkspaceLeaf>{
  let leaf=workspace.getLeavesOfType(viewType)[0];
  if(!leaf){
    leaf=workspace.getLeaf("tab");
    await leaf.setViewState({type:viewType,active:true});
  }
  await workspace.revealLeaf(leaf);
  workspace.setActiveLeaf(leaf,{focus:true});
  return leaf;
}
