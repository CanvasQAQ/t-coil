#!/usr/bin/env node
'use strict';
const {readFileSync,statSync}=require('node:fs');
const {basename}=require('node:path');
const {limit}=require('../network');
const command=require('./command');

function readFile(path) {
  const info=statSync(path);
  if (!info.isFile()) throw Error('请输入 S 参数文件路径。');
  if (info.size>limit) throw Error('S 参数文件不能超过 16 MB。');
  return {name:basename(path),text:readFileSync(path,'utf8')};
}
function extractFile(path,options) {
  return command.extract(readFile(path),options);
}
function extract(name,text,options) {
  return command.extract({name:basename(name),text},options);
}
module.exports={extract,extractFile};

if (require.main===module) {
  try { console.log(command.run(process.argv.slice(2),readFile,'node '+basename(__filename))); }
  catch (error) {
    console.error('tcoil-fit: '+error.message);
    process.exitCode=1;
  }
}
