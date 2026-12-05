import {describe,expect,it} from "vitest";
import {validateUserAdminEdit} from "@/lib/user-admin";
describe("admin editing user roles",()=>{
 it("no longer asks for a product on the account (products get their rep in the sales hub)",()=>{expect(validateUserAdminEdit({actorId:"a",targetId:"b",role:"sales_rep",active:true})).toBeNull()});
 it("prevents an admin from demoting their own account",()=>{expect(validateUserAdminEdit({actorId:"a",targetId:"a",role:"sales_rep",active:true})).toBe("لا يمكنك تغيير دور حسابك الحالي")});
 it("allows editing another user role",()=>{expect(validateUserAdminEdit({actorId:"a",targetId:"b",role:"admin",active:true})).toBeNull()});
});
