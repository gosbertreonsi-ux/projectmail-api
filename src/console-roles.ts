export type ConsoleRole="owner"|"admin"|"developer"|"billing"|"viewer";
const VIEW_EVENTS=new Set<ConsoleRole>(["owner","admin","developer","viewer","billing"]);
const INVITE_ROLES:Record<ConsoleRole,readonly ConsoleRole[]>={
  owner:["owner","admin","developer","billing","viewer"],
  admin:["developer","billing","viewer"],
  developer:[],billing:[],viewer:[]
};
export function canViewEvents(role:ConsoleRole):boolean{return VIEW_EVENTS.has(role)}
export function canInvite(role:ConsoleRole,target:ConsoleRole):boolean{
 return INVITE_ROLES[role]?.includes(target)??false;
}
export function canReadAudit(role:ConsoleRole):boolean{return role==="owner"||role==="admin"}
