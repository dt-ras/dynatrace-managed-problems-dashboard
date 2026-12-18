#!/usr/bin/env node
/*
 * dt-proxy.js - zero-dependency, read-only same-origin proxy for the Problems dashboard.
 * Needs only Node.js 16+ (no npm install).
 *
 *   Serves   GET /                     -> dynatrace-managed-problems-dashboard.html (same folder)
 *   Forwards GET /e/<env>/api/v2/problems...                 -> Managed cluster
 *            GET /e/<env>/api/config/v1/managementZones      -> Managed cluster
 *   Everything else is rejected (403/405). The Api-Token is added here, so it never reaches the browser.
 *
 * Configuration (environment variables):
 *   DT_TARGET   required  Cluster URL, e.g. https://managed.example.com   (HTTPS only)
 *   DT_TOKEN    required  Read-only token (problems.read; add ReadConfig for management zone listing)
 *   PORT        optional  default 8080
 *   HOST        optional  default 127.0.0.1 (this machine only). Set 0.0.0.0 to share on your network
 *                         - then put TLS in front of it, because this script speaks plain HTTP.
 *   NODE_EXTRA_CA_CERTS   path to your internal CA bundle if the cluster uses a private CA.
 *                         TLS verification is never disabled by this script.
 *
 * Example (macOS/Linux):  DT_TARGET=https://managed.example.com DT_TOKEN=dt0c01.xxx node dt-proxy.js
 * Example (PowerShell):   $env:DT_TARGET="https://managed.example.com"; $env:DT_TOKEN="dt0c01.xxx"; node dt-proxy.js
 */
'use strict';
const http=require('http'),https=require('https'),fs=require('fs'),path=require('path');
const TARGET=process.env.DT_TARGET,TOKEN=process.env.DT_TOKEN;
const PORT=+process.env.PORT||8080,HOST=process.env.HOST||'127.0.0.1';
const PAGE=path.join(__dirname,'dynatrace-managed-problems-dashboard.html');
if(!TARGET||!TOKEN){console.error('Set DT_TARGET and DT_TOKEN (see header of this file).');process.exit(1);}
const T=new URL(TARGET);
if(T.protocol!=='https:'&&!(T.protocol==='http:'&&['localhost','127.0.0.1'].includes(T.hostname))){console.error('DT_TARGET must be https://');process.exit(1);}
const client=T.protocol==='https:'?https:http;
const ALLOW=[/^\/e\/[^/]+\/api\/v2\/problems$/,/^\/e\/[^/]+\/api\/config\/v1\/managementZones$/];

const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://local');
  const deny=(c,m)=>{res.writeHead(c,{'content-type':'text/plain'});res.end(m);};
  if(req.method!=='GET')return deny(405,'Read-only proxy: GET only');
  if(u.pathname==='/'||u.pathname==='/index.html'){
    return fs.readFile(PAGE,(e,b)=>{
      if(e)return deny(500,'Cannot read '+PAGE);
      res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(b);
    });
  }
  if(!ALLOW.some(r=>r.test(u.pathname)))return deny(403,'Path not allowed by proxy');
  const out=client.request({
    protocol:T.protocol,hostname:T.hostname,port:T.port||undefined,method:'GET',
    path:u.pathname+u.search,                      // query (incl. nextPageKey) passed through untouched
    headers:{Accept:'application/json',Authorization:'Api-Token '+TOKEN,Host:T.host}
  },up=>{
    res.writeHead(up.statusCode,{'content-type':up.headers['content-type']||'application/json','cache-control':'no-store',
      ...(up.headers['retry-after']?{'retry-after':up.headers['retry-after']}:{})});
    up.pipe(res);
  });
  out.setTimeout(60000,()=>out.destroy(new Error('upstream timeout')));
  out.on('error',e=>{
    // Network/TLS failure between proxy and cluster: tell the dashboard clearly (HTTP 502).
    if(!res.headersSent)deny(502,'Proxy could not reach '+T.host+': '+(e.code||e.message));else res.destroy();
    console.error(new Date().toISOString(),'upstream error:',e.code||e.message);
  });
  out.end();
});
server.listen(PORT,HOST,()=>console.log('Dashboard: http://'+(HOST==='0.0.0.0'?'localhost':HOST)+':'+PORT+'/?env=<ENVIRONMENT_ID>   (cluster: '+T.host+')'));
