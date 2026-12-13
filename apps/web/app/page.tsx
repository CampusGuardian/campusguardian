 "use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { io, type Socket } from "socket.io-client";

import { API, API_ORIGIN, apiRequest } from "../services/api";
import { NAV, statuses, ticketStatuses } from "../lib/types";
import type { User, Device, Location, Incident, Ticket, Frame, Page } from "../lib/types";
import { age, fmt, locName } from "../lib/format";

import { Metric, Badge, Empty, Panel, TrendBars } from "../components/common";

function telemetryReading(device: Device, key: string): unknown {
  const telemetry = device.latestTelemetry;
  if (!telemetry || typeof telemetry !== "object") return undefined;
  // Current MQTT telemetry stores named readings at the top level; the
  // authenticated runtime-frame path stores raw channel values separately.
  // Never reinterpret channel1/2/3 as temperature, humidity or gas units.
  const readings = (telemetry as any).readings;
  if (readings && typeof readings === "object" && key in readings) return readings[key];
  return Object.prototype.hasOwnProperty.call(telemetry, key) ? (telemetry as any)[key] : undefined;
}

function displayReading(device: Device, key: string, suffix = ""): string {
  const value = telemetryReading(device, key);
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}${suffix}`;
}

function displayState(device: Device, key: string): string {
  const value = telemetryReading(device, key);
  if (typeof value === "boolean") return value ? "ACTIVE" : "CLEAR";
  if (typeof value === "string" && value.trim()) return value.replaceAll("_", " ");
  return "UNKNOWN";
}

export default function HomePage() {
  const [token,setToken]=useState("");
  const [user,setUser]=useState<User|null>(null);
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [acceptToken,setAcceptToken]=useState("");
  const [acceptPassword,setAcceptPassword]=useState("");
  const [acceptPasswordConfirm,setAcceptPasswordConfirm]=useState("");
  const [page,setPage]=useState<Page>("Dashboard");
  const [devices,setDevices]=useState<Device[]>([]);
  const [locations,setLocations]=useState<Location[]>([]);
  const [incidents,setIncidents]=useState<Incident[]>([]);
  const [tickets,setTickets]=useState<Ticket[]>([]);
  const [notifications,setNotifications]=useState<any[]>([]);
  const [unreadNotifications,setUnreadNotifications]=useState(0);
  const [notificationsOpen,setNotificationsOpen]=useState(false);
  const [desktopPermission,setDesktopPermission]=useState<NotificationPermission>("default");
  const desktopPermissionRef=useRef<NotificationPermission>("default");
  const lastDesktopNotificationRef=useRef<string>("");
  const [health,setHealth]=useState<any>(null);
  const [selectedDevice,setSelectedDevice]=useState<Device|null>(null);
  const [selectedLocationId,setSelectedLocationId]=useState("");
  const [deviceFrames,setDeviceFrames]=useState<Frame[]>([]);
  const [selectedIncident,setSelectedIncident]=useState<Incident|null>(null);
  const [selectedTicket,setSelectedTicket]=useState<Ticket|null>(null);
  const [incidentReason,setIncidentReason]=useState("");
  const [ticketReason,setTicketReason]=useState("");
  const [ticketNote,setTicketNote]=useState("");
  const [assigneeId,setAssigneeId]=useState("");
  const [filterSeverity,setFilterSeverity]=useState("ALL");
  const [filterStatus,setFilterStatus]=useState("ALL");
  const [filterTicketStatus,setFilterTicketStatus]=useState("ALL");
  const [search,setSearch]=useState("");
  const [range,setRange]=useState(24);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [connection,setConnection]=useState<"connecting"|"live"|"polling"|"offline">("connecting");
  const [sessions,setSessions]=useState<any[]>([]);
  const [accountEmail,setAccountEmail]=useState("");
  const [accountName,setAccountName]=useState("");
  const [accountRole,setAccountRole]=useState("RESIDENT");
  const [accountLocation,setAccountLocation]=useState("");
  const [invitations,setInvitations]=useState<any[]>([]);
  const [accounts,setAccounts]=useState<any[]>([]);
  const [inviteToken,setInviteToken]=useState("");
  const [reportTitle,setReportTitle]=useState("");
  const [reportDescription,setReportDescription]=useState("");
  const [reportCategory,setReportCategory]=useState("GENERAL");
  const [reportSeverity,setReportSeverity]=useState("WARNING");
  const [reportLocationId,setReportLocationId]=useState("");
  const [reportDeviceId,setReportDeviceId]=useState("");
  const socketRef=useRef<Socket|null>(null);
  const subscriptionRef=useRef<{locations:string[];devices:string[]}>({locations:[],devices:[]});
  const tokenRef=useRef("");

  subscriptionRef.current={locations:locations.map(x=>x.locationId),devices:devices.map(x=>x.deviceId)};

  const api = useCallback(async (path:string, options:RequestInit={}) => apiRequest(
    path,
    tokenRef.current,
    options,
    next => { tokenRef.current=next; setToken(next); },
  ),[]);

  const loadNotifications = useCallback(async () => {
    if(!tokenRef.current)return;
    try{const r=await api("/notifications?limit=40");setNotifications(Array.isArray(r?.data)?r.data:[]);setUnreadNotifications(Number(r?.unreadCount)||0);}
    catch(e){setError(e instanceof Error?e.message:"Could not load notifications");}
  },[api]);

  const load = useCallback(async (quiet=false) => {
    if(!tokenRef.current)return;
    if(!quiet)setLoading(true);
    try {
      // Residents are explicitly forbidden from the maintenance endpoint.
      // Do not let that expected 403 take down their entire dashboard.
      const ticketRequest = user?.role === "RESIDENT"
        ? Promise.resolve({ data: [] })
        : api("/maintenance/tickets?limit=100");
      const [d,l,i,t,h]=await Promise.all([
        api("/devices"),api("/devices/locations"),api("/incidents?limit=100"),ticketRequest,api("/devices/health/summary")
      ]);
      setDevices(Array.isArray(d?.data)?d.data:[]);
      setLocations(Array.isArray(l?.data)?l.data:[]);
      setIncidents(Array.isArray(i?.data)?i.data:[]);
      setTickets(Array.isArray(t?.data)?t.data:[]);
      setHealth(h?.data||null);
      void loadNotifications();
      const activeSocket=socketRef.current;
      if(activeSocket?.connected){
        activeSocket.emit("subscribe",{locationIds:(Array.isArray(l?.data)?l.data:[]).map((x:Location)=>x.locationId),deviceIds:(Array.isArray(d?.data)?d.data:[]).map((x:Device)=>x.deviceId)},(ack:any)=>{if(!ack?.ok)setConnection("polling");});
        setConnection("live");
      } else setConnection("polling");
      setError("");
    } catch(e){setConnection("offline");setError(e instanceof Error?e.message:"Unable to load campus data");}
    finally{if(!quiet)setLoading(false);}
  },[api,loadNotifications,user?.role]);

  const restore = useCallback(async()=>{
    try{
      const refreshed=await fetch(`${API}/auth/refresh`,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:"{}"});
      if(!refreshed.ok)return;
      const r=await refreshed.json();const next=r?.data?.accessToken;
      if(!next)return;
      tokenRef.current=next;setToken(next);setUser(r.data.user);
      const me=await fetch(`${API}/auth/me`,{headers:{Authorization:`Bearer ${next}`},credentials:"include",cache:"no-store"});
      if(me.ok){const u=await me.json();setUser(u.data);}
    }catch{/* Login screen remains available when no refresh session exists. */}
  },[]);
  useEffect(()=>{
    if(typeof window!=="undefined" && "Notification" in window) {
      desktopPermissionRef.current=window.Notification.permission;
      setDesktopPermission(window.Notification.permission);
    }
  },[]);
  const enableDesktopNotifications=async()=>{
    if(typeof window==="undefined" || !("Notification" in window)){
      setNotice("Desktop notifications are not supported by this browser.");
      return;
    }
    try{
      const permission=await window.Notification.requestPermission();
      desktopPermissionRef.current=permission;
      setDesktopPermission(permission);
      setNotice(permission==="granted"
        ?"Desktop alerts enabled for this browser while the dashboard is open."
        :permission==="denied"
          ?"Desktop notifications are blocked in browser settings."
          :"Desktop notification permission was not granted.");
    }catch{
      setNotice("Could not request desktop notification permission.");
    }
  };
  useEffect(()=>{void restore();},[restore]);
  useEffect(()=>{if(token)void load();},[token,load]);
  useEffect(()=>{
    if(!token)return;
    const timer=setInterval(()=>void load(true),20000);
    return()=>clearInterval(timer);
  },[token,load]);

  useEffect(()=>{
    if(!token||!user)return;
    const socket=io(API_ORIGIN,{path:"/socket.io",transports:["websocket","polling"],auth:{accessToken:token}});
    socketRef.current=socket;
    socket.on("connect",()=>{setConnection("live");socket.emit("subscribe",{locationIds:subscriptionRef.current.locations,deviceIds:subscriptionRef.current.devices},(ack:any)=>{if(!ack?.ok)setConnection("polling");});});
    socket.on("connect_error",()=>setConnection("polling"));
    socket.on("disconnect",()=>setConnection("polling"));
    const events=["telemetry.updated","device.online","device.offline","incident.created","incident.updated","ticket.updated","configuration.updated"];
    events.forEach(event=>socket.on(event,()=>void load(true)));
    socket.on("notification.created",(event:any)=>{
      void loadNotifications();
      if(desktopPermissionRef.current!=="granted" || typeof window==="undefined" || !("Notification" in window))return;
      const notification=event?.data?.notification||event?.data||event?.notification||event;
      const title=typeof notification?.title==="string" ? notification.title : "Campus Guardian alert";
      const body=typeof notification?.body==="string" ? notification.body
        : typeof notification?.message==="string" ? notification.message : "";
      if(!body)return;
      const key=String(notification?._id||notification?.notificationId||notification?.eventId||`${title}:${body}`);
      if(lastDesktopNotificationRef.current===key)return;
      lastDesktopNotificationRef.current=key;
      try{new window.Notification(title,{body,tag:key});}catch{/* In-app notification centre remains available. */}
    });
    return()=>{socket.disconnect();socketRef.current=null;};
  },[token,user,load,loadNotifications]);

  const acceptInvitation=async()=>{if(acceptPassword!==acceptPasswordConfirm){setError("Passwords do not match.");return;}setBusy(true);setError("");try{await fetch(`${API}/accounts/invitations/accept`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:acceptToken.trim(),password:acceptPassword})}).then(async r=>{const b=await r.json().catch(()=>null);if(!r.ok)throw new Error(b?.error?.message||"Invitation could not be accepted");return b;});setNotice("Invitation accepted. Your account is pending manual administrator verification; you cannot sign in yet.");setAcceptToken("");setAcceptPassword("");setAcceptPasswordConfirm("");}catch(e){setError(e instanceof Error?e.message:"Invitation could not be accepted");}finally{setBusy(false);}};
  const login=async(e:FormEvent)=>{
    e.preventDefault();setBusy(true);setError("");
    try{
      const r=await fetch(`${API}/auth/login`,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:email.trim(),password})});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw new Error(data?.error?.message||data?.message||"Sign in failed");
      const next=data?.data?.accessToken;if(!next||!data?.data?.user)throw new Error("Login response is missing a session");
      tokenRef.current=next;setToken(next);setUser(data.data.user);setPassword("");
    }catch(e){setError(e instanceof Error?e.message:"Sign in failed");}
    finally{setBusy(false);}
  };
  const logout=async()=>{try{await api("/auth/logout",{method:"POST"});}catch{}tokenRef.current="";setToken("");setUser(null);setDevices([]);setLocations([]);setIncidents([]);setTickets([]);setNotifications([]);setUnreadNotifications(0);socketRef.current?.disconnect();};

  const submitIssueReport=async()=>{
    const location=locations.find(l=>l.locationId===reportLocationId);
    if(!location){setError("Select the location where the issue occurred.");return;}
    if(reportTitle.trim().length<4||reportDescription.trim().length<8){setError("Title must be at least 4 characters and description at least 8 characters.");return;}
    let siteId=location.siteId||"";
    let ancestor:Location|undefined=location;
    const visited=new Set<string>();
    while(!siteId&&ancestor?.parentLocationId&&!visited.has(ancestor.locationId)){
      visited.add(ancestor.locationId);
      ancestor=locations.find(x=>x.locationId===ancestor?.parentLocationId);
      if(ancestor?.type==="SITE")siteId=ancestor.locationId;
    }
    if(!siteId){setError("This location has no site association in the backend. Fix the location hierarchy before reporting against it.");return;}
    const linkedDevice=reportDeviceId?devices.find(d=>d.deviceId===reportDeviceId):undefined;
    if(reportDeviceId&&(!linkedDevice||linkedDevice.locationId!==location.locationId)){setError("The selected device is not assigned to the selected location.");return;}
    setBusy(true);setError("");
    try{
      const body:any={title:reportTitle.trim(),description:reportDescription.trim(),category:reportCategory,severity:reportSeverity,locationId:location.locationId,siteId,isSimulated:false};
      if(location.buildingId)body.buildingId=location.buildingId;
      if(location.floorId)body.floorId=location.floorId;
      if(linkedDevice)body.deviceId=linkedDevice.deviceId;
      const result=await api("/reports",{method:"POST",body:JSON.stringify(body)});
      setReportTitle("");setReportDescription("");setReportDeviceId("");
      setNotice(result?.message||"Issue report submitted. It is recorded as user-reported; sensor verification is not implied.");
      await load(true);
      if(result?.data){setSelectedIncident(result.data);setPage("Incidents");}
    }catch(e){setError(e instanceof Error?e.message:"Could not submit issue report");}
    finally{setBusy(false);}
  };

  const loadAccounts=async()=>{try{const [a,i]=await Promise.all([api("/accounts/users"),api("/accounts/invitations")]);setAccounts(Array.isArray(a?.data)?a.data:[]);setInvitations(Array.isArray(i?.data)?i.data:[]);}catch(e){setError(e instanceof Error?e.message:"Could not load account administration");}};
  const createInvitation=async()=>{if(!accountEmail.trim()||!accountName.trim()||!accountLocation){setError("Email, display name and assigned room/location are required.");return;}setBusy(true);setError("");try{const r=await api("/accounts/invitations",{method:"POST",body:JSON.stringify({email:accountEmail.trim(),displayName:accountName.trim(),role:accountRole,scope:{global:false,siteIds:[],buildingIds:[],floorIds:[],locationIds:[accountLocation]}})});setInviteToken(r?.data?.token||"");setAccountEmail("");setAccountName("");await loadAccounts();setNotice("Invitation created. Copy the one-time token and deliver it through your approved institutional channel.");}catch(e){setError(e instanceof Error?e.message:"Could not create invitation");}finally{setBusy(false);}};
  const verifyInvitation=async(id:string,decision:"APPROVE"|"REJECT")=>{setBusy(true);try{await api(`/accounts/invitations/${encodeURIComponent(id)}/verify`,{method:"POST",body:JSON.stringify({decision,reason:decision==="REJECT"?"Rejected by administrator":undefined})});await loadAccounts();setNotice(`Invitation ${decision.toLowerCase()}d.`);}catch(e){setError(e instanceof Error?e.message:"Could not process invitation");}finally{setBusy(false);}};
  const setAccountEnabled=async(id:string,enabled:boolean)=>{try{await api(`/accounts/users/${encodeURIComponent(id)}/${enabled?"enable":"disable"}`,{method:"POST"});await loadAccounts();}catch(e){setError(e instanceof Error?e.message:"Could not update account");}};
  const loadSessions=async()=>{try{const r=await api("/auth/sessions");setSessions(Array.isArray(r?.data)?r.data:[]);}catch(e){setError(e instanceof Error?e.message:"Could not load sessions");}};
  const revokeOtherSessions=async()=>{setBusy(true);try{await api("/auth/logout-all",{method:"POST"});tokenRef.current="";setToken("");setUser(null);setDevices([]);setLocations([]);setIncidents([]);setTickets([]);setNotifications([]);setUnreadNotifications(0);socketRef.current?.disconnect();}catch(e){setError(e instanceof Error?e.message:"Could not revoke sessions");}finally{setBusy(false);}};
  const revokeSessionById=async(id:string)=>{try{await api(`/auth/sessions/${encodeURIComponent(id)}`,{method:"DELETE"});await loadSessions();}catch(e){setError(e instanceof Error?e.message:"Could not revoke session");}};
  const markNotificationRead=async(n:any)=>{
    try{await api(`/notifications/${encodeURIComponent(n._id)}/read`,{method:"POST"});await loadNotifications();}
    catch(e){setError(e instanceof Error?e.message:"Could not mark notification read");}
  };
  const openNotification=async(n:any)=>{
    if(!n.readAt)await markNotificationRead(n);
    setNotificationsOpen(false);
    if(n.resourceType==="INCIDENT"){const found=incidents.find(i=>i.incidentId===n.resourceId);await openIncident(found||({incidentId:n.resourceId} as Incident));}
    else {const found=tickets.find(t=>t.ticketId===n.resourceId);await openTicket(found||({ticketId:n.resourceId} as Ticket));}
  };
  const markAllNotificationsRead=async()=>{try{await api("/notifications/read-all",{method:"POST"});await loadNotifications();}catch(e){setError(e instanceof Error?e.message:"Could not mark notifications read");}};

  const openDevice=async(d:Device)=>{
    setSelectedDevice(d);setPage("Devices");setDeviceFrames([]);
    try{const r=await api(`/devices/${encodeURIComponent(d.deviceId)}/telemetry?limit=50`);setDeviceFrames(Array.isArray(r?.data)?r.data:[]);}
    catch(e){setError(e instanceof Error?e.message:"Could not load telemetry history");}
  };
  const openIncident=async(i:Incident)=>{
    try{const r=await api(`/incidents/${encodeURIComponent(i.incidentId)}`);setSelectedIncident(r?.data?.incident||i);setPage("Incidents");}
    catch(e){setError(e instanceof Error?e.message:"Could not load incident detail");}
  };
  const openTicket=async(t:Ticket)=>{
    try{const r=await api(`/maintenance/tickets/${encodeURIComponent(t.ticketId)}`);setSelectedTicket(r?.data||t);setPage("Maintenance");}
    catch(e){setError(e instanceof Error?e.message:"Could not load ticket detail");}
  };
  const incidentAction=async(action:"acknowledge"|"assign"|"start"|"resolve"|"verify"|"close"|"reopen",passed?:boolean)=>{
    if(!selectedIncident)return;
    if(["resolve","close","reopen"].includes(action)&&incidentReason.trim().length<3){setError("Enter a reason before this transition.");return;}
    setBusy(true);setError("");
    try{
      const body:any={};if(incidentReason.trim())body.reason=incidentReason.trim();if(action==="verify")body.passed=passed;if(action==="assign"){if(!/^[a-f\d]{24}$/i.test(assigneeId)){throw new Error("Enter a valid 24-character user ID; the API does not expose a staff directory.");}body.assignedTo=assigneeId;}
      const r=await api(`/incidents/${encodeURIComponent(selectedIncident.incidentId)}/${action}`,{method:"POST",body:JSON.stringify(body)});
      setSelectedIncident(r?.data||selectedIncident);setIncidentReason("");if(action==="assign")setAssigneeId("");await load(true);setNotice(`Incident ${action} completed.`);
    }catch(e){setError(e instanceof Error?e.message:`Could not ${action} incident`);}
    finally{setBusy(false);}
  };
  const ticketAction=async(action:"assign"|"start"|"block"|"resolve"|"verify"|"close"|"reopen",passed?:boolean)=>{
    if(!selectedTicket)return;
    if(["block","resolve","reopen"].includes(action)&&ticketReason.trim().length<3){setError("Enter a reason before this transition.");return;}
    setBusy(true);setError("");
    try{
      const body:any={};if(ticketReason.trim())body.reason=ticketReason.trim();if(action==="verify")body.passed=passed;if(action==="assign"){if(!/^[a-f\d]{24}$/i.test(assigneeId)){throw new Error("Enter a valid 24-character user ID; the API does not expose a staff directory.");}body.assignedTo=assigneeId;}
      const r=await api(`/maintenance/tickets/${encodeURIComponent(selectedTicket.ticketId)}/${action}`,{method:"POST",body:JSON.stringify(body)});
      setSelectedTicket(r?.data||selectedTicket);setTicketReason("");if(action==="assign")setAssigneeId("");await load(true);setNotice(`Work order ${action} completed.`);
    }catch(e){setError(e instanceof Error?e.message:`Could not ${action} work order`);}
    finally{setBusy(false);}
  };
  const addWorkEntry=async()=>{
    if(!selectedTicket||ticketNote.trim().length<2)return;
    setBusy(true);setError("");
    try{const r=await api(`/maintenance/tickets/${encodeURIComponent(selectedTicket.ticketId)}/entries`,{method:"POST",body:JSON.stringify({text:ticketNote.trim(),kind:"WORK"})});setSelectedTicket(r?.data||selectedTicket);setTicketNote("");await load(true);setNotice("Work entry recorded.");}
    catch(e){setError(e instanceof Error?e.message:"Could not add work entry");}
    finally{setBusy(false);}
  };
  const createWorkOrder=async(incident:Incident)=>{
    const title=window.prompt("Work order title",`Investigate: ${incident.title}`);if(!title)return;
    const description=window.prompt("Work order description",incident.description);if(!description)return;
    setBusy(true);setError("");
    try{const r=await api(`/incidents/${encodeURIComponent(incident.incidentId)}/work-orders`,{method:"POST",body:JSON.stringify({title,description,priority:incident.severity==="CRITICAL"?"CRITICAL":incident.severity==="HIGH"?"HIGH":"NORMAL"})});setSelectedTicket(r?.data||null);await load(true);setNotice("Maintenance work order created.");setPage("Maintenance");}
    catch(e){setError(e instanceof Error?e.message:"Could not create work order");}
    finally{setBusy(false);}
  };

  const filteredIncidents=useMemo(()=>incidents.filter(i=>(filterSeverity==="ALL"||i.severity===filterSeverity)&&(filterStatus==="ALL"||i.status===filterStatus)&&(`${i.title} ${i.incidentId} ${i.locationId} ${i.deviceId||""}`).toLowerCase().includes(search.toLowerCase())),[incidents,filterSeverity,filterStatus,search]);
  const filteredTickets=useMemo(()=>tickets.filter(t=>(filterTicketStatus==="ALL"||t.status===filterTicketStatus)&&(`${t.title} ${t.ticketId} ${t.locationId}`).toLowerCase().includes(search.toLowerCase())),[tickets,filterTicketStatus,search]);
  const counts=useMemo(()=>({total:devices.length,online:devices.filter(d=>d.status==="ONLINE").length,stale:devices.filter(d=>d.status==="STALE").length,offline:devices.filter(d=>d.status==="OFFLINE").length,critical:incidents.filter(i=>i.severity==="CRITICAL"&&!["RESOLVED","CLOSED"].includes(i.status)).length,warning:incidents.filter(i=>["WARNING","HIGH"].includes(i.severity)&&!["RESOLVED","CLOSED"].includes(i.status)).length,openTickets:tickets.filter(t=>!["RESOLVED","CLOSED"].includes(t.status)).length}),[devices,incidents,tickets]);
  const activeIncidents=incidents.filter(i=>!["RESOLVED","CLOSED"].includes(i.status));
  const roomNodes=devices.filter(d=>d.deviceRole==="SENSING_NODE"&&d.nodeType==="ROOM");
  const waterNodes=devices.filter(d=>d.deviceRole==="SENSING_NODE"&&d.nodeType==="WATER"&&d.commissioningState==="ACTIVE");
  const gasSmokeIncidents=activeIncidents.filter(i=>/gas|smoke|mq-?2|air.?quality/i.test(`${i.category||""} ${i.title||""} ${i.description||""}`))
    .sort((a,b)=>({CRITICAL:0,HIGH:1,WARNING:2,INFO:3}[a.severity as "CRITICAL"|"HIGH"|"WARNING"|"INFO"]??4)-({CRITICAL:0,HIGH:1,WARNING:2,INFO:3}[b.severity as "CRITICAL"|"HIGH"|"WARNING"|"INFO"]??4));
  const incidentTrend=useMemo(()=>Array.from({length:7},(_,offset)=>{const day=new Date();day.setHours(0,0,0,0);day.setDate(day.getDate()-(6-offset));const next=new Date(day);next.setDate(next.getDate()+1);return {label:day.toLocaleDateString(undefined,{weekday:"short"}),value:incidents.filter(i=>{const d=new Date(i.createdAt);return d>=day&&d<next;}).length};}),[incidents]);
  const lastUpdated=useMemo(()=>{const times=[...devices.map(d=>d.lastSeen),...incidents.map(i=>i.updatedAt||i.createdAt)].filter(Boolean).map(x=>new Date(x as string).getTime());return times.length?new Date(Math.max(...times)).toLocaleString():"No backend timestamp returned";},[devices,incidents]);

  if(!user)return <main className="loginWrap"><div className="loginCard"><form onSubmit={login}><div className="brandMark">CG</div><span className="eyebrow">CAMPUS GUARDIAN</span><h1>Operations sign in</h1><p>Secure access to campus monitoring and operations.</p><label>Email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="username" required/></label><label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" required/></label><button className="primary full" disabled={busy}>{busy?"Signing in…":"Sign in"}</button></form><hr/><h2>Accept an invitation</h2><p>Use the one-time invitation token provided by your institution.</p><label>Invitation token<input value={acceptToken} onChange={e=>setAcceptToken(e.target.value)} autoComplete="off"/></label><label>Create password<input type="password" value={acceptPassword} onChange={e=>setAcceptPassword(e.target.value)} autoComplete="new-password"/></label><label>Confirm password<input type="password" value={acceptPasswordConfirm} onChange={e=>setAcceptPasswordConfirm(e.target.value)} autoComplete="new-password"/></label><button className="ghost full" disabled={busy||!acceptToken||!acceptPassword} onClick={()=>void acceptInvitation()}>Accept invitation</button>{error&&<div className="errorBox">{error}</div>}{notice&&<div className="noticeBox">{notice}</div>}<small>Registration is invitation-only. All accounts require manual verification before activation.</small></div></main>;

  const globalAdmin=user.role==="ADMIN"&&user.scope?.global===true;
  const canOperate=["ADMIN","MANAGER","MAINTENANCE_WORKER"].includes(user.role);
  const canManage=["ADMIN","MANAGER"].includes(user.role);
  const pageTitle:Record<Page,string>={Dashboard:"Campus overview",Campus:"Campus map & locations",Rooms:"Room status",Water:"Water systems",Devices:"Device health",Incidents:"Incident management",Maintenance:"Maintenance operations",Analytics:"Operational analytics",History:"Event history",Reports:"Reports",Settings:"Settings & access",Accounts:"Users & access"};
  const selectedLocationDevices=(id:string)=>devices.filter(d=>d.locationId===id);
  const locationStatus=(id:string)=>{const ds=selectedLocationDevices(id);const open=activeIncidents.filter(i=>i.locationId===id);return open.some(i=>i.severity==="CRITICAL")?"CRITICAL":open.length?"WARNING":ds.length>0&&ds.every(d=>d.status==="OFFLINE")?"OFFLINE":ds.some(d=>d.status==="STALE")?"STALE":ds.length>0&&ds.every(d=>d.status==="ONLINE")?"ONLINE":"UNKNOWN";};

  return <main className="shell">
    <aside className="sidebar"><div className="brandRow"><div className="brandMark">CG</div><div><b>Campus Guardian</b><small>INFRASTRUCTURE OPERATIONS</small></div></div>
      {NAV.map(group=><div className="navGroup" key={group.group}><span className="navGroupTitle">{group.group}</span>{group.items.filter(item=>(item!=="Settings"||globalAdmin)&&(item!=="Accounts"||canManage)&&(item!=="Maintenance"||user.role!=="RESIDENT")).map(item=><button key={item} className={`navItem ${page===item?"active":""}`} onClick={()=>setPage(item)}><i/>{item}</button>)}</div>)}
      <div className="sidebarFoot"><span className={`connectionDot ${connection}`}/>{connection==="live"?"SOCKET CONNECTED":connection==="polling"?"POLLING FALLBACK":connection==="offline"?"OFFLINE":"CONNECTING"}<small>Last data: {lastUpdated}</small></div>
    </aside>
    <section className="main">
      <header className="topbar"><div><span className="breadcrumb">CAMPUS / {page.toUpperCase()}</span><h1>{pageTitle[page]}</h1></div><div className="topActions"><label className="searchBox">⌕ <input placeholder="Search incidents, devices…" value={search} onChange={e=>setSearch(e.target.value)}/></label><button className="ghost notificationBell" onClick={()=>{setNotificationsOpen(v=>!v);if(!notificationsOpen)void loadNotifications();}}>♢ Notifications {unreadNotifications>0&&<b>{unreadNotifications>99?"99+":unreadNotifications}</b>}</button><button className="ghost desktopAlertButton" onClick={()=>void enableDesktopNotifications()} disabled={desktopPermission==="granted"} title="Browser notifications require permission and the dashboard tab to remain open">{desktopPermission==="granted"?"Desktop alerts on":"Enable desktop alerts"}</button><span className="userChip">{user.displayName||user.email}<small>{user.role}</small></span><button className="ghost" onClick={()=>void load()}>↻ Refresh</button><button className="ghost" onClick={logout}>Sign out</button></div></header>
      {notificationsOpen&&<section className="notificationPanel"><div className="notificationPanelHead"><b>Notifications</b><div><small>{unreadNotifications} unread</small><button className="textButton" onClick={()=>void markAllNotificationsRead()} disabled={unreadNotifications===0}>Mark all read</button><button className="textButton" onClick={()=>setNotificationsOpen(false)}>Close</button></div></div>{notifications.length===0?<p className="muted">No notifications yet.</p>:notifications.map(n=><button key={n._id} className={`notificationItem ${n.readAt?"read":"unread"}`} onClick={()=>void openNotification(n)}><span><b>{n.title}</b><small>{n.body}</small><small>{fmt(n.createdAt)} · {n.resourceId}</small></span>{!n.readAt&&<i/>}</button>)}</section>}
      <div className="pageIntro"><div><span className="eyebrow">SENSE · UNDERSTAND · PREDICT · ACT</span><h2>{page==="Dashboard"?"See what needs attention.":pageTitle[page]}</h2><p>Backend-authoritative operational state · No fabricated health scores or sensor units.</p></div><span className="dataStamp">{connection==="live"?"REALTIME CONNECTED":"REST REFRESH"} · {lastUpdated}</span></div>
      {error&&<div className="errorBox">{error}<button onClick={()=>void load()}>Retry</button></div>}{notice&&<div className="noticeBox">{notice}<button onClick={()=>setNotice("")}>Dismiss</button></div>}
      {loading?<div className="loadingBar">Loading campus data…</div>:null}

      {page==="Dashboard"&&<>
        <div className="metricGrid">
          <Metric label="REGISTERED DEVICES" value={counts.total} note={`${counts.online} online · ${counts.stale} stale · ${counts.offline} offline`}/>
          <Metric label="CRITICAL INCIDENTS" value={counts.critical} note="Unresolved backend incidents"/>
          <Metric label="WARNINGS / HIGH" value={counts.warning} note="Unresolved backend incidents"/>
          <Metric label="OPEN WORK ORDERS" value={counts.openTickets} note="Not resolved or closed"/>
        </div>
        <div className="sensorOverviewGrid">
          <Panel title="Room environment" eyebrow="DHT11 · LATEST BACKEND READINGS">
            {roomNodes.length===0?<Empty title="No room nodes registered" detail="Room temperature and humidity appear when active room-node telemetry is available."/>:
              <div className="sensorNodeList">{roomNodes.map(d=><article className="sensorNodeCard" key={d.deviceId}>
                <div className="sensorNodeHead"><div><b>{locName(d.locationId,locations)}</b><small>{d.deviceId}</small></div><Badge value={d.status}/></div>
                <div className="sensorValues">
                  <div><small>TEMPERATURE</small><strong>{displayReading(d,"temperatureC"," °C")}</strong></div>
                  <div><small>HUMIDITY</small><strong>{displayReading(d,"humidityPct"," %")}</strong></div>
                </div>
                <small className="sensorFreshness">{d.status==="STALE"||d.status==="OFFLINE"?"Last valid report ":"Updated "}{age(d.lastSeen)}</small>
              </article>)}</div>}
          </Panel>
          <Panel title="Water system" eyebrow="FLOW · VOLUME · POINT STATES">
            {waterNodes.length===0?<Empty title="No active water nodes" detail="Water telemetry is shown only for ACTIVE WATER-profile nodes."/>:
              <div className="sensorNodeList">{waterNodes.map(d=><article className="sensorNodeCard" key={d.deviceId}>
                <div className="sensorNodeHead"><div><b>{locName(d.locationId,locations)}</b><small>{d.deviceId}</small></div><Badge value={d.status}/></div>
                <div className="sensorValues waterValues">
                  <div><small>FLOW RATE</small><strong>{displayReading(d,"flowRateLMin"," L/min")}</strong></div>
                  <div><small>TOTAL VOLUME</small><strong>{displayReading(d,"totalVolumeL"," L")}</strong></div>
                </div>
                <div className="waterStates"><span>Tank float <b>{displayState(d,"tankFloatState")}</b></span><span>Moisture <b>{displayState(d,"rainDetected")}</b></span></div>
                <small className="sensorFreshness">Updated {age(d.lastSeen)} · Float switch is a single-point state, not a percentage.</small>
              </article>)}</div>}
          </Panel>
          <Panel title="Gas / smoke warnings" eyebrow="MQ SENSOR · BACKEND-CLASSIFIED EVENTS">
            <div className={`gasStatusBlock ${gasSmokeIncidents.length?"hasGasIncident":"gasUnknown"}`}>
              <span className="gasStatusMark">{gasSmokeIncidents.length?"!":"?"}</span>
              <div><small>ACTIVE GAS / SMOKE CASES</small><strong>{gasSmokeIncidents.length?gasSmokeIncidents.length:"No active case"}</strong></div>
              {gasSmokeIncidents.length>0&&<Badge value={gasSmokeIncidents[0].severity}/>}
            </div>
            {gasSmokeIncidents.length>0?gasSmokeIncidents.slice(0,3).map(i=><button className="listRow" key={i.incidentId} onClick={()=>void openIncident(i)}>
              <span><b>{i.title}</b><small>{locName(i.locationId,locations)} · {fmt(i.createdAt)}</small></span><Badge value={i.status}/>
            </button>):<p className="muted gasDisclaimer">No active gas/smoke incident has been returned by the backend. This is not proof that the air is normal.</p>}
            <div className="calibrationNotice"><b>Calibration requirement</b><span>The dashboard will show warning severity from backend-classified gas/smoke incidents. The current telemetry contract does not expose an MQ-2 calibrated status or calibration record, so no ADC-to-warning conversion or AQI score is invented here.</span></div>
          </Panel>
        </div>
        <div className="twoCol">
          <Panel title="Campus locations" eyebrow="SITE STRUCTURE">
            <div className="locationGrid">
              {locations.filter(l => l.type === "ROOM" || l.type === "UTILITY_AREA").map(l => {
                const ds = selectedLocationDevices(l.locationId);
                const open = activeIncidents.filter(i => i.locationId === l.locationId);
                const status = open.some(i => i.severity === "CRITICAL") ? "CRITICAL"
                  : open.length ? "WARNING"
                  : ds.length > 0 && ds.every(d => d.status === "OFFLINE") ? "OFFLINE"
                  : ds.some(d => d.status === "STALE") ? "STALE"
                  : ds.length > 0 && ds.every(d => d.status === "ONLINE") ? "ONLINE" : "UNKNOWN";
                return <button className="locationTile" key={l.locationId} onClick={() => {setSelectedLocationId(l.locationId);setPage("Rooms");}}>
                  <b>{l.name}</b><small>{l.locationId}</small><Badge value={status}/>
                  <small>{ds.length} devices · {open.length} open issues</small>
                </button>;
              })}
              {locations.length === 0 && <Empty title="No campus locations" detail="The backend has not returned active locations for this account."/>}
            </div>
          </Panel>
          <Panel title="Active incidents" eyebrow="REQUIRES ATTENTION" action={<button className="textButton" onClick={() => setPage("Incidents")}>View all →</button>}>
            {activeIncidents.slice(0,7).map(i => <button className="listRow" key={i.incidentId} onClick={() => void openIncident(i)}>
              <span><b>{i.title}</b><small>{locName(i.locationId,locations)} · {fmt(i.createdAt)}</small></span>
              <Badge value={i.severity}/><Badge value={i.status}/>
            </button>)}
            {activeIncidents.length === 0 && <Empty title="No active incidents" detail="No unresolved incident records were returned."/>}
          </Panel>
        </div>
        <div className="twoCol"><Panel title="Device health" eyebrow="CONNECTIVITY"><div className="healthRows">{["ONLINE","STALE","OFFLINE","UNHEALTHY","DISABLED","UNKNOWN"].map(s=><div key={s}><span>{s}</span><b>{health?.counts?.find((x:any)=>x.status===s)?.count??0}</b></div>)}</div></Panel><Panel title="Maintenance workload" eyebrow="WORK ORDERS">{ticketStatuses.map(s=>{const n=tickets.filter(t=>t.status===s).length;return n?<div className="barRow" key={s}><span>{s.replaceAll("_"," ")}</span><div><i style={{width:`${Math.max(3,n/Math.max(1,tickets.length)*100)}%`}}/></div><b>{n}</b></div>:null})}{tickets.length===0&&<Empty title="No work orders" detail="Maintenance workload will appear when backend work orders exist."/>}</Panel></div>
      </>}

      {page==="Campus"&&<Panel title="Campus map" eyebrow="LOCATION HIERARCHY"><p className="muted">The backend supplies a location hierarchy, not floorplan coordinates. This is a schematic location map, not a surveyed building drawing.</p><div className="campusTree">{locations.filter(x=>x.type==="SITE").map(site=><div className="treeSite" key={site.locationId}><h3>{site.name}</h3><small>{site.locationId}</small><div className="treeChildren">{locations.filter(x=>x.parentLocationId===site.locationId).map(building=><div className="treeBuilding" key={building.locationId}><b>{building.name}</b><small>{building.locationId}</small><div className="treeChildren">{locations.filter(x=>x.parentLocationId===building.locationId).map(floor=><div className="treeFloor" key={floor.locationId}><b>{floor.name}</b><div className="roomGrid">{locations.filter(x=>x.parentLocationId===floor.locationId).map(room=><button className="locationTile" key={room.locationId} onClick={()=>{setSelectedLocationId(room.locationId);setPage("Rooms");}}><b>{room.name}</b><small>{room.locationId}</small><Badge value={locationStatus(room.locationId)}/></button>)}</div></div>)}</div></div>)}</div></div>)}{locations.length===0&&<Empty title="Campus structure unavailable" detail="Create or assign locations through the administration workflow."/>}</div></Panel>}

      {page==="Rooms"&&<>
        <Panel title="Rooms & utility areas" eyebrow="LOCATION STATUS"><div className="tableWrap"><table><thead><tr><th>Location</th><th>Type</th><th>Devices</th><th>Connectivity</th><th>Open incidents</th><th>Status</th></tr></thead><tbody>{locations.filter(l=>l.type==="ROOM"||l.type==="UTILITY_AREA").map(l=>{const ds=selectedLocationDevices(l.locationId);const open=activeIncidents.filter(i=>i.locationId===l.locationId);const st=open.some(i=>i.severity==="CRITICAL")?"CRITICAL":open.length?"WARNING":ds.length>0&&ds.every(d=>d.status==="OFFLINE")?"OFFLINE":ds.some(d=>d.status==="STALE")?"STALE":ds.length>0&&ds.every(d=>d.status==="ONLINE")?"ONLINE":"UNKNOWN";return <tr key={l.locationId}><td><button className="textButton" onClick={()=>setSelectedLocationId(l.locationId)}>{l.name}</button><small>{l.locationId}</small></td><td>{l.type}</td><td>{ds.length}</td><td>{ds.filter(d=>d.status==="ONLINE").length} online / {ds.length} total</td><td>{open.length}</td><td><Badge value={st}/></td></tr>})}</tbody></table></div>{locations.length===0&&<Empty title="No rooms returned" detail="No active locations are available in your account scope."/>}</Panel>
        {selectedLocationId&&<Panel title={locName(selectedLocationId,locations)} eyebrow="ROOM / AREA INVESTIGATION" action={<button className="textButton" onClick={()=>setSelectedLocationId("")}>Close</button>}>
          <p className="muted">Location ID: {selectedLocationId}. Status is derived only from backend incident and device state; no frontend health score is calculated.</p>
          <h4>Devices in this location</h4>
          {selectedLocationDevices(selectedLocationId).map(d=><div className="listRow" key={d.deviceId}><span><b>{d.deviceId}</b><small>{d.hardwareFamily||"Unknown hardware"} · {d.nodeType||"Profile unknown"} · Last seen {age(d.lastSeen)}</small></span><Badge value={d.status}/><button className="textButton" onClick={()=>void openDevice(d)}>Inspect</button></div>)}
          {selectedLocationDevices(selectedLocationId).length===0&&<p className="muted">No registered devices are assigned to this location.</p>}
          <h4>Active incidents</h4>
          {activeIncidents.filter(i=>i.locationId===selectedLocationId).map(i=><div className="listRow" key={i.incidentId}><span><b>{i.title}</b><small>{i.incidentId} · {fmt(i.createdAt)}</small></span><Badge value={i.severity}/><button className="textButton" onClick={()=>void openIncident(i)}>Investigate</button></div>)}
          {activeIncidents.filter(i=>i.locationId===selectedLocationId).length===0&&<p className="muted">No unresolved incidents are linked to this location.</p>}
          <h4>Maintenance history</h4>
          {tickets.filter(t=>t.locationId===selectedLocationId).map(t=><div className="listRow" key={t.ticketId}><span><b>{t.title}</b><small>{t.ticketId} · {fmt(t.createdAt)}</small></span><Badge value={t.status}/><button className="textButton" onClick={()=>void openTicket(t)}>Open</button></div>)}
          {tickets.filter(t=>t.locationId===selectedLocationId).length===0&&<p className="muted">No maintenance work orders are linked to this location.</p>}
        </Panel>}
      </>}

      {page==="Water"&&(()=>{const waterNodes=devices.filter(d=>d.deviceRole==="SENSING_NODE"&&d.nodeType==="WATER"&&d.commissioningState==="ACTIVE");const waterTelemetry=waterNodes.filter(d=>d.latestTelemetry);return <><div className="metricGrid"><Metric label="CLAIMED WATER NODES" value={waterNodes.length} note="Only ACTIVE WATER sensing nodes are counted"/><Metric label="WATER NODES REPORTING" value={waterTelemetry.length} note="Claimed water nodes with stored telemetry"/><Metric label="WATER INCIDENTS" value={incidents.filter(i=>i.category==="WATER").length} note="Backend-classified water incidents"/></div><Panel title="Water monitoring" eyebrow="CLAIMED WATER INFRASTRUCTURE"><p className="muted">Only claimed (ACTIVE) WATER-profile sensing nodes appear here. ROOM nodes, unclaimed devices and unrelated telemetry are excluded.</p>{waterNodes.length===0?<Empty title="No water nodes claimed" detail="There are currently no ACTIVE WATER-profile sensing nodes in this account's scope. Claim and activate a WATER node before water telemetry appears here."/>:<div className="tableWrap"><table><thead><tr><th>Device</th><th>Location</th><th>Node profile</th><th>Channel 1</th><th>Channel 2</th><th>Channel 3</th><th>Last seen</th></tr></thead><tbody>{waterNodes.map(d=><tr key={d.deviceId}><td><button className="textButton" onClick={()=>void openDevice(d)}>{d.deviceId}</button></td><td>{locName(d.locationId,locations)}</td><td>{d.nodeType}</td>{[0,1,2].map(i=><td key={i}>{d.latestTelemetry?.values?.[i]??d.latestTelemetry?.[`channel${i+1}`]??"—"}</td>)}<td>{age(d.lastSeen)}</td></tr>)}</tbody></table></div>}</Panel></>})()}

      {page==="Devices"&&<><Panel title="Device registry" eyebrow="INFRASTRUCTURE HEALTH"><div className="tableWrap"><table><thead><tr><th>Device</th><th>Location</th><th>Hardware</th><th>Role / Profile</th><th>Commissioning</th><th>Connectivity</th><th>Last seen</th><th/></tr></thead><tbody>{devices.map(d=><tr key={d.deviceId}><td><b>{d.deviceId}</b><small>{d.firmwareVersion||"Firmware unknown"}</small></td><td>{locName(d.locationId,locations)}</td><td>{d.hardwareFamily||"—"}</td><td>{d.deviceRole||"—"} / {d.nodeType||"—"}</td><td><Badge value={d.commissioningState}/></td><td><Badge value={d.status}/></td><td>{age(d.lastSeen)}</td><td><button className="textButton" onClick={()=>void openDevice(d)}>Inspect →</button></td></tr>)}</tbody></table></div>{devices.length===0&&<Empty title="No devices in scope" detail="The backend returned no devices for this account."/>}</Panel>
        {selectedDevice&&<Panel title={selectedDevice.deviceId} eyebrow="DEVICE DETAIL" action={<button className="textButton" onClick={()=>setSelectedDevice(null)}>Close</button>}><div className="metricGrid"><Metric label="CONNECTIVITY" value={selectedDevice.status||"UNKNOWN"} note={`Last seen ${age(selectedDevice.lastSeen)}`}/><Metric label="HARDWARE" value={selectedDevice.hardwareFamily||"Unknown"} note={selectedDevice.hardwareModel||"Model not supplied"}/><Metric label="FIRMWARE" value={selectedDevice.firmwareVersion||"Unknown"} note={`Master ${selectedDevice.masterId||"unassigned"}`}/><Metric label="PROFILE" value={selectedDevice.nodeType||"Unknown"} note={`Commissioning ${selectedDevice.commissioningState||"UNKNOWN"}`}/></div><h4>Sensor capabilities reported by registry</h4>{selectedDevice.sensors?.length?<pre className="jsonEvidence">{JSON.stringify(selectedDevice.sensors,null,2)}</pre>:<p className="muted">No sensor capability inventory is registered for this device.</p>}<p className="muted">Latest health reason: {(selectedDevice as any).lastHealthReason||"Not supplied"}</p><h4>Latest raw telemetry</h4><div className="rawChannels">{[0,1,2].map(i=><div key={i}><small>CHANNEL {i+1}</small><b>{selectedDevice.latestTelemetry?.values?.[i]??selectedDevice.latestTelemetry?.[`channel${i+1}`]??"—"}</b></div>)}</div><h4>Recent authenticated telemetry frames</h4><div className="tableWrap"><table><thead><tr><th>Received</th><th>Sequence</th><th>Channel 1</th><th>Channel 2</th><th>Channel 3</th></tr></thead><tbody>{deviceFrames.map((f,i)=><tr key={`${f.sequence}-${i}`}><td>{fmt(f.serverReceivedAt)}</td><td>{f.sequence}</td>{[0,1,2].map(j=><td key={j}>{f.values?.[j]??"—"}</td>)}</tr>)}</tbody></table></div>{deviceFrames.length===0&&<p className="muted">No telemetry history is available for this device.</p>}</Panel>}</>}

      {page==="Incidents"&&<><Panel title="Incident register" eyebrow="ACTIONABLE EVENTS"><div className="filterRow"><select value={filterSeverity} onChange={e=>setFilterSeverity(e.target.value)}><option value="ALL">All severity</option>{["CRITICAL","HIGH","WARNING","INFO"].map(x=><option key={x}>{x}</option>)}</select><select value={filterStatus} onChange={e=>setFilterStatus(e.target.value)}><option value="ALL">All status</option>{statuses.map(x=><option key={x}>{x}</option>)}</select><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search incident, location, device"/></div><div className="tableWrap"><table><thead><tr><th>Severity</th><th>Incident</th><th>Location</th><th>Detected</th><th>Status</th><th>Assigned user</th><th>Source</th><th/></tr></thead><tbody>{filteredIncidents.map(i=><tr key={i.incidentId}><td><Badge value={i.severity}/></td><td><b>{i.title}</b><small>{i.incidentId}</small></td><td>{locName(i.locationId,locations)}</td><td>{fmt(i.createdAt)}</td><td><Badge value={i.status}/></td><td>{i.assignedTo||"Unassigned"}</td><td>{i.source}{i.isSimulated?" · SIMULATED":""}</td><td><button className="textButton" onClick={()=>void openIncident(i)}>Investigate →</button></td></tr>)}</tbody></table></div>{filteredIncidents.length===0&&<Empty title="No matching incidents" detail="No incidents match the current filters."/>}</Panel>
        {selectedIncident&&<Panel title={selectedIncident.title} eyebrow={`INCIDENT ${selectedIncident.incidentId}`} action={<button className="textButton" onClick={()=>setSelectedIncident(null)}>Close</button>}><div className="incidentHero"><Badge value={selectedIncident.severity}/><Badge value={selectedIncident.status}/><span>{locName(selectedIncident.locationId,locations)}</span><span>{fmt(selectedIncident.createdAt)}</span></div><p>{selectedIncident.description}</p>{selectedIncident.isSimulated&&<p className="simulated">SIMULATED INCIDENT</p>}<h4>Evidence</h4>{selectedIncident.evidence?.length?<pre className="jsonEvidence">{JSON.stringify(selectedIncident.evidence,null,2)}</pre>:<p className="muted">No evidence payload was stored for this incident.</p>}<h4>Timeline</h4><div className="timeline">{(selectedIncident.timeline||[]).map((e,i)=><div key={i}><i/><section><b>{e.action} · {e.fromState||"—"} → {e.toState||"—"}</b><small>{fmt(e.occurredAt)} {e.reason?`· ${e.reason}`:""}</small></section></div>)}</div>{canOperate&&<><label className="fieldLabel">Reason for transition<input value={incidentReason} onChange={e=>setIncidentReason(e.target.value)} placeholder="Required for resolve / close / reopen"/></label>{canManage&&<><label className="fieldLabel">Assign to staff user ID<input value={assigneeId} onChange={e=>setAssigneeId(e.target.value)} placeholder="24-character MongoDB user ID"/></label><button className="ghost" disabled={busy||!/^[a-f\d]{24}$/i.test(assigneeId)} onClick={()=>void incidentAction("assign")}>Assign incident</button></>}<div className="actionRow">{selectedIncident.status==="OPEN"&&<button className="primary" disabled={busy} onClick={()=>void incidentAction("acknowledge")}>Acknowledge</button>}{["ACKNOWLEDGED","ASSIGNED","REOPENED"].includes(selectedIncident.status)&&<button className="primary" disabled={busy} onClick={()=>void incidentAction("start")}>In progress</button>}{["IN_PROGRESS","ASSIGNED","ACKNOWLEDGED"].includes(selectedIncident.status)&&<button className="primary" disabled={busy||incidentReason.trim().length<3} onClick={()=>void incidentAction("resolve")}>Resolve</button>}{canManage&&selectedIncident.status==="RESOLVED"&&<button className="primary" disabled={busy} onClick={()=>void incidentAction("verify",true)}>Verify passed</button>}{canManage&&selectedIncident.status==="RESOLVED"&&<button className="ghost" disabled={busy} onClick={()=>void incidentAction("verify",false)}>Verify failed</button>}{canManage&&selectedIncident.status==="RESOLVED"&&<button className="ghost" disabled={busy||incidentReason.trim().length<3} onClick={()=>void incidentAction("close")}>Close</button>}{canManage&&["CLOSED","RESOLVED"].includes(selectedIncident.status)&&<button className="ghost" disabled={busy||incidentReason.trim().length<3} onClick={()=>void incidentAction("reopen")}>Reopen</button>}{canManage&&<button className="ghost" onClick={()=>void createWorkOrder(selectedIncident)}>Create work order</button>}</div></>}</Panel>}</>}

      {page==="Maintenance"&&<><Panel title="Maintenance workload" eyebrow="OPERATIONAL FOLLOW-THROUGH"><div className="metricGrid"><Metric label="OPEN" value={tickets.filter(t=>t.status==="OPEN").length}/><Metric label="ASSIGNED" value={tickets.filter(t=>t.status==="ASSIGNED").length}/><Metric label="IN PROGRESS" value={tickets.filter(t=>t.status==="IN_PROGRESS").length}/><Metric label="OVERDUE" value={tickets.filter(t=>t.dueAt&&new Date(t.dueAt)<new Date()&&!["RESOLVED","CLOSED"].includes(t.status)).length}/></div><div className="filterRow"><select value={filterTicketStatus} onChange={e=>setFilterTicketStatus(e.target.value)}><option value="ALL">All work-order statuses</option>{ticketStatuses.map(x=><option key={x}>{x}</option>)}</select></div><div className="tableWrap"><table><thead><tr><th>Priority</th><th>Work order</th><th>Location</th><th>Status</th><th>Due</th><th/></tr></thead><tbody>{filteredTickets.map(t=><tr key={t.ticketId}><td><Badge value={t.priority}/></td><td><b>{t.title}</b><small>{t.ticketId} · {t.incidentId}</small></td><td>{locName(t.locationId,locations)}</td><td><Badge value={t.status}/></td><td>{fmt(t.dueAt)}</td><td><button className="textButton" onClick={()=>void openTicket(t)}>Open →</button></td></tr>)}</tbody></table></div>{filteredTickets.length===0&&<Empty title="No work orders" detail="No maintenance tickets match the current view."/>}</Panel>
        {selectedTicket&&<Panel title={selectedTicket.title} eyebrow={`WORK ORDER ${selectedTicket.ticketId}`} action={<button className="textButton" onClick={()=>setSelectedTicket(null)}>Close</button>}><div className="incidentHero"><Badge value={selectedTicket.priority}/><Badge value={selectedTicket.status}/><span>{locName(selectedTicket.locationId,locations)}</span><span>Due {fmt(selectedTicket.dueAt)}</span></div><p>{selectedTicket.description}</p><label className="fieldLabel">Work performed / note<textarea value={ticketNote} onChange={e=>setTicketNote(e.target.value)} placeholder="Record work, evidence or observations"/></label><button className="primary" disabled={busy||ticketNote.trim().length<2||!canOperate} onClick={()=>void addWorkEntry()}>Add work entry</button>{canManage&&<><label className="fieldLabel">Assign to staff user ID<input value={assigneeId} onChange={e=>setAssigneeId(e.target.value)} placeholder="24-character MongoDB user ID"/></label><button className="ghost" disabled={busy||!/^[a-f\d]{24}$/i.test(assigneeId)} onClick={()=>void ticketAction("assign")}>Assign work order</button></>}<label className="fieldLabel">Transition reason<input value={ticketReason} onChange={e=>setTicketReason(e.target.value)} placeholder="Required for block, resolve or reopen"/></label><div className="actionRow">{["OPEN","ASSIGNED","REOPENED"].includes(selectedTicket.status)&&canOperate&&<button className="primary" onClick={()=>void ticketAction("start")}>Start</button>}{["ASSIGNED","IN_PROGRESS"].includes(selectedTicket.status)&&canOperate&&<button className="ghost" disabled={ticketReason.trim().length<3} onClick={()=>void ticketAction("block")}>Block</button>}{["IN_PROGRESS","BLOCKED","REOPENED"].includes(selectedTicket.status)&&canOperate&&<button className="primary" disabled={ticketReason.trim().length<3} onClick={()=>void ticketAction("resolve")}>Resolve</button>}{canManage&&["RESOLVED","VERIFICATION_FAILED"].includes(selectedTicket.status)&&<><button className="primary" onClick={()=>void ticketAction("verify",true)}>Verify passed</button><button className="ghost" onClick={()=>void ticketAction("verify",false)}>Verify failed</button></>}{canManage&&selectedTicket.status==="RESOLVED"&&<button className="ghost" onClick={()=>void ticketAction("close")}>Close</button>}{canManage&&["CLOSED","RESOLVED"].includes(selectedTicket.status)&&<button className="ghost" disabled={ticketReason.trim().length<3} onClick={()=>void ticketAction("reopen")}>Reopen</button>}</div><h4>Work history</h4><div className="timeline">{(selectedTicket.workEntries||[]).map((e,i)=><div key={i}><i/><section><b>{e.kind} · {e.text}</b><small>{fmt(e.occurredAt)}</small></section></div>)}{(selectedTicket.transitions||[]).map((e,i)=><div key={`t${i}`}><i/><section><b>{e.action} · {e.fromState||"—"} → {e.toState||"—"}</b><small>{fmt(e.occurredAt)} {e.reason||""}</small></section></div>)}</div></Panel>}</>}

      {page==="Analytics"&&<><div className="metricGrid"><Metric label="INCIDENTS IN DATASET" value={incidents.length} note="Maximum 100 returned by current API endpoint"/><Metric label="WORK ORDERS" value={tickets.length} note="Maximum 100 returned by current API endpoint"/><Metric label="DEVICES" value={devices.length} note="Scope-filtered registry"/></div><Panel title="Incident creation trend" eyebrow="LAST 7 CALENDAR DAYS"><TrendBars items={incidentTrend}/><p className="muted">Counts are grouped from actual incident creation timestamps returned by the current API. This is a bounded descriptive view, not a prediction.</p></Panel><Panel title="Incident categories" eyebrow="OBSERVED RECORDS">{["WATER","ELECTRICAL","ENVIRONMENT","DEVICE","GENERAL"].map(c=><div className="barRow" key={c}><span>{c}</span><div><i style={{width:`${Math.max(0,incidents.filter(i=>i.category===c).length/Math.max(1,incidents.length)*100)}%`}}/></div><b>{incidents.filter(i=>i.category===c).length}</b></div>)}</Panel><Panel title="Device availability snapshot" eyebrow="CURRENT BACKEND STATUS">{["ONLINE","STALE","OFFLINE","UNHEALTHY","UNKNOWN"].map(s=><div className="barRow" key={s}><span>{s}</span><div><i style={{width:`${devices.filter(d=>d.status===s).length/Math.max(1,devices.length)*100}%`}}/></div><b>{devices.filter(d=>d.status===s).length}</b></div>)}</Panel><p className="muted">These are descriptive counts from the currently loaded backend records, not predictive analytics. Long-range trends require a dedicated aggregated analytics API.</p></>}

      {page==="History"&&<Panel title="Operational history" eyebrow="PERSISTED EVENTS"><div className="filterRow"><select value={range} onChange={e=>setRange(Number(e.target.value))}><option value={24}>Last 24 hours</option><option value={168}>Last 7 days</option><option value={720}>Last 30 days</option></select></div><div className="timeline">{[...incidents.map(i=>({kind:"INCIDENT",id:i.incidentId,title:i.title,status:i.status,at:i.updatedAt||i.createdAt,locationId:i.locationId,open:()=>void openIncident(i)})),...tickets.map(t=>({kind:"MAINTENANCE",id:t.ticketId,title:t.title,status:t.status,at:t.updatedAt||t.createdAt,locationId:t.locationId,open:()=>void openTicket(t)})),...devices.filter(d=>d.lastSeen).map(d=>({kind:"DEVICE",id:d.deviceId,title:"Device last seen",status:d.status||"UNKNOWN",at:d.lastSeen as string,locationId:d.locationId||"",open:()=>void openDevice(d)}))].filter(e=>Date.now()-new Date(e.at).getTime()<=range*3600000).sort((a,b)=>new Date(b.at).getTime()-new Date(a.at).getTime()).slice(0,100).map((e,i)=><div key={`${e.kind}-${e.id}-${i}`}><i/><section><b>{e.kind} · {e.title}</b><small>{e.id} · {locName(e.locationId,locations)} · {fmt(e.at)}</small><button className="textButton" onClick={e.open}>Open record →</button></section></div>)}</div></Panel>}

      {page==="Reports"&&<>
        <Panel title="Report an issue" eyebrow="USER-REPORTED · BACKEND RECORDED">
          <p className="muted">Submit a maintenance or campus issue. Reports are recorded as user-reported; submission does not imply sensor verification.</p>
          <div className="formGrid">
            <label>Issue title<input value={reportTitle} onChange={e=>setReportTitle(e.target.value)} maxLength={160} placeholder="e.g. Water leakage near Room 204"/></label>
            <label>Category<select value={reportCategory} onChange={e=>setReportCategory(e.target.value)}><option value="GENERAL">General</option><option value="WATER">Water</option><option value="ENVIRONMENT">Environment / gas / smoke</option><option value="DEVICE">Device / sensor</option><option value="ELECTRICAL">Electrical</option></select></label>
            <label>Severity<select value={reportSeverity} onChange={e=>setReportSeverity(e.target.value)}><option value="INFO">Information</option><option value="WARNING">Warning</option><option value="HIGH">High</option><option value="CRITICAL">Critical</option></select></label>
            <label>Location<select value={reportLocationId} onChange={e=>{setReportLocationId(e.target.value);setReportDeviceId("");}}><option value="">Select location</option>{locations.filter(l=>["ROOM","UTILITY_AREA"].includes(l.type)).map(l=><option key={l.locationId} value={l.locationId}>{l.name} · {l.locationId}</option>)}</select></label>
            <label>Related device (optional)<select value={reportDeviceId} onChange={e=>setReportDeviceId(e.target.value)}><option value="">No specific device</option>{devices.filter(d=>d.locationId===reportLocationId).map(d=><option key={d.deviceId} value={d.deviceId}>{d.deviceId}</option>)}</select></label>
            <label className="wideField">Description<textarea value={reportDescription} onChange={e=>setReportDescription(e.target.value)} rows={4} maxLength={4000} placeholder="Describe what happened, where it is, and any relevant details."/></label>
          </div>
          <div className="actionRow"><button className="primary" disabled={busy||!reportLocationId||reportTitle.trim().length<4||reportDescription.trim().length<8} onClick={()=>void submitIssueReport()}>{busy?"Submitting…":"Submit issue report"}</button></div>
        </Panel>
        <Panel title={user.role==="RESIDENT"?"My reported issues":"Reported issues in your scope"} eyebrow="BACKEND INCIDENT RECORDS">
          {incidents.filter(i=>i.source==="MANUAL_REPORT").length===0?<Empty title="No submitted issue reports" detail="Reports submitted through this form will appear here after the backend accepts them."/>:
            <div className="tableWrap"><table><thead><tr><th>Issue</th><th>Location</th><th>Severity</th><th>Status</th><th>Reported</th><th/></tr></thead><tbody>{incidents.filter(i=>i.source==="MANUAL_REPORT").map(i=><tr key={i.incidentId}><td><b>{i.title}</b><small>{i.incidentId}</small></td><td>{locName(i.locationId,locations)}</td><td><Badge value={i.severity}/></td><td><Badge value={i.status}/></td><td>{fmt(i.createdAt)}</td><td><button className="textButton" onClick={()=>void openIncident(i)}>Track →</button></td></tr>)}</tbody></table></div>}
        </Panel>
        {canManage&&<Panel title="Operational report export" eyebrow="CURRENT API DATA"><p className="muted">Export the currently loaded, scope-filtered incident, device and maintenance records. This is a data extract, not a scheduled or audited report engine.</p><div className="actionRow"><button className="primary" onClick={()=>{const rows=[...incidents.map(i=>({recordType:"INCIDENT",id:i.incidentId,title:i.title,status:i.status,severity:i.severity,locationId:i.locationId,createdAt:i.createdAt})),...tickets.map(t=>({recordType:"MAINTENANCE",id:t.ticketId,title:t.title,status:t.status,severity:t.priority,locationId:t.locationId,createdAt:t.createdAt}))];const keys=["recordType","id","title","status","severity","locationId","createdAt"];const csv=[keys.join(","),...rows.map(r=>keys.map(k=>JSON.stringify((r as any)[k]??"")).join(","))].join("\n");const url=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));const a=document.createElement("a");a.href=url;a.download="campus-guardian-operational-export.csv";a.click();URL.revokeObjectURL(url);}}>Export incidents + work orders CSV</button></div><small>Data is limited to what the current API endpoints return (up to 100 incidents and 100 work orders).</small></Panel>}
      </>}

      {page==="Accounts"&&canManage&&<><div className="twoCol"><Panel title="Create invitation" eyebrow="ADMIN-CONTROLLED REGISTRATION"><label>Email<input type="email" value={accountEmail} onChange={e=>setAccountEmail(e.target.value)} placeholder="resident@example.edu"/></label><label>Display name<input value={accountName} onChange={e=>setAccountName(e.target.value)} placeholder="Resident name"/></label><label>Role<select value={accountRole} onChange={e=>setAccountRole(e.target.value)}><option value="RESIDENT">Resident</option><option value="MAINTENANCE_WORKER">Maintenance worker</option>{globalAdmin&&<><option value="MANAGER">Manager / Warden</option><option value="ADMIN">Administrator</option></>}</select></label><label>Assigned room / location<select value={accountLocation} onChange={e=>setAccountLocation(e.target.value)}><option value="">Select location</option>{locations.filter(l=>l.type==="ROOM"||accountRole!=="RESIDENT").map(l=><option key={l.locationId} value={l.locationId}>{l.name} · {l.locationId}</option>)}</select></label><button className="primary" disabled={busy} onClick={()=>void createInvitation()}>Create invitation</button>{inviteToken&&<div className="noticeBox"><b>One-time invitation token</b><p className="mono">{inviteToken}</p><button className="ghost" onClick={()=>void navigator.clipboard?.writeText(inviteToken)}>Copy token</button><small>Share securely. This token is shown only once.</small></div>}</Panel><Panel title="Pending manual verification" eyebrow="ACCOUNT APPROVAL"><button className="ghost" onClick={()=>void loadAccounts()}>Refresh</button>{invitations.filter(i=>i.status==="PENDING_VERIFICATION").map(i=><div className="listRow" key={i._id}><div><b>{i.displayName}</b><small>{i.email} · {i.role}</small><small>{i.scope?.locationIds?.join(", ")}</small></div><button className="primary" onClick={()=>void verifyInvitation(i._id,"APPROVE")} disabled={busy}>Approve</button><button className="ghost" onClick={()=>void verifyInvitation(i._id,"REJECT")} disabled={busy}>Reject</button></div>)}{!invitations.some(i=>i.status==="PENDING_VERIFICATION")&&<Empty title="No pending verifications" detail="Accepted invitations will appear here for manual identity verification."/>}</Panel></div><Panel title="User directory" eyebrow="ACCOUNT STATUS"><button className="ghost" onClick={()=>void loadAccounts()}>Refresh users</button>{accounts.map(a=><div className="listRow" key={a._id}><div><b>{a.displayName}</b><small>{a.email} · {a.role} · {a.status}</small><small>{a.scope?.locationIds?.join(", ")||"No location scope"}</small></div>{a.status==="ACTIVE"?<button className="ghost" onClick={()=>void setAccountEnabled(a._id,false)}>Disable</button>:<button className="primary" onClick={()=>void setAccountEnabled(a._id,true)}>Enable</button>}</div>)}</Panel></>}
      {page==="Settings"&&<><Panel title="Account & permissions" eyebrow="AUTHENTICATED SESSION"><div className="settingsGrid"><div><small>DISPLAY NAME</small><b>{user.displayName||"—"}</b></div><div><small>EMAIL</small><b>{user.email}</b></div><div><small>ROLE</small><b>{user.role}</b></div><div><small>GLOBAL ADMIN</small><b>{user.scope?.global?"Yes":"No"}</b></div><div><small>SITE SCOPE</small><b>{user.scope?.siteIds?.join(", ")||"None listed"}</b></div><div><small>LOCATION SCOPE</small><b>{user.scope?.locationIds?.join(", ")||"None listed"}</b></div></div><p className="muted">Authorization is enforced by the backend. Navigation visibility is not a security boundary. Profile editing and password changes are not exposed by the supplied API, so this page does not simulate those actions.</p></Panel><Panel title="Active sessions" eyebrow="SECURITY"><button className="ghost" onClick={()=>void loadSessions()}>Load sessions</button><button className="ghost" onClick={()=>void revokeOtherSessions()} disabled={busy}>Sign out all sessions</button>{sessions.map(session=><div className="settingsGrid" key={session.sessionId}><div><small>SESSION</small><b>{session.current?"Current session":"Other session"}</b></div><div><small>CREATED</small><b>{fmt(session.createdAt)}</b></div><div><small>EXPIRES</small><b>{fmt(session.expiresAt)}</b></div>{!session.current&&<button className="ghost" onClick={()=>void revokeSessionById(session.sessionId)}>Revoke</button>}</div>)}</Panel><Panel title="Connection & data integrity" eyebrow="SYSTEM STATUS"><p>API: {API}</p><p>Realtime: {connection}</p><p>Last data timestamp: {lastUpdated}</p><p>Current data source: authenticated backend endpoints</p><p>Sensor semantics: raw channels remain unmapped unless defined by a device contract.</p></Panel></>}
    </section>
  </main>;
}
