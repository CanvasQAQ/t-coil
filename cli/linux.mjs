// Compiled with the shared FitCommand and a copy of the runtime notices.
import * as os from 'os';
import * as std from 'std';

function readFile(path,limit) {
  const [info,err]=os.stat(path);
  if (err) throw Error('无法读取 '+path+'，'+std.strerror(Math.abs(err)));
  if ((info.mode & os.S_IFMT)!==os.S_IFREG) throw Error('请输入 S 参数文件路径。');
  if (info.size>limit) throw Error('S 参数文件不能超过 16 MB。');
  const text=std.loadFile(path);
  if (text===null) throw Error('无法读取 '+path+'。');
  return {name:path.split('/').at(-1),text,bytes:info.size};
}

try {
  const [program,...args]=scriptArgs;
  if (args.length===1 && args[0]==='--licenses') std.out.puts(licenses);
  else std.out.puts(globalThis.FitCommand.run(args,readFile,program)+'\n');
} catch (error) {
  std.err.puts('tcoil-fit: '+error.message+'\n');
  std.exit(1);
}
