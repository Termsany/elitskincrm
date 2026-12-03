import {describe,expect,it} from "vitest";
import {resolvePlanCreation} from "@/lib/plan-permissions";
describe("plan ownership",()=>{
 it("the admin does not build plans for reps",()=>{expect(()=>resolvePlanCreation({actorId:"admin",role:"admin",requestedUserId:"rep-1"})).toThrow("يُعدّ المندوب الخطة بنفسه")});
 it("always assigns a rep plan to the rep account",()=>{expect(resolvePlanCreation({actorId:"rep-1",role:"sales_rep",requestedUserId:"rep-2"})).toEqual({ownerId:"rep-1",status:"pending"})});
});
