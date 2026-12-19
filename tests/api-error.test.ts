import {it,expect} from "vitest";
import {apiError} from "../src/api-error";
it("reports bad file parameters without echoing documents or tokens",()=>{
  const message=apiError(400,{error:{code:"invalid_value",param:"messages[1].content[1].file.file_data",type:"privateKey",message:"bad PDF data:application/pdf;base64,SECRET privateKey"}},"privateKey").message;
  expect(message).toContain("invalid_value");
  expect(message).toContain("file_data");
  expect(message).toContain("PDF");
  expect(message).not.toMatch(/SECRET|privateKey|base64/);
});
it("distinguishes context errors from unsupported formats",()=>{
  expect(apiError(400,{error:{code:"context_length_exceeded",message:"PDF"}},"").message).toContain("上下文");
  expect(apiError(400,null,"").message).toContain("拒绝请求");
});
