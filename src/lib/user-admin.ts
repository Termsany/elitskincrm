/** Products are put on a rep in «المبيعات ← الربط» (products.rep_id), not on the account. */
export function validateUserAdminEdit({actorId,targetId,role,active}:{actorId:string;targetId:string;role?:string;active?:boolean}){
 if(actorId===targetId && role && role!=="admin") return "لا يمكنك تغيير دور حسابك الحالي";
 if(actorId===targetId && active===false) return "لا يمكنك إيقاف حسابك الحالي";
 return null;
}
