#!/usr/bin/env node

const { program } = require('commander');
const chalk = require('chalk');
const { execSync } = require('child_process');
const inquirer = require('inquirer');

program
  .name('ai-port-doctor')
  .description('Diagnose and fix port conflicts instantly')
  .version('1.0.0')
  .argument('[port]', 'Port number to check (or comma-separated list)')
  .option('-k, --kill', 'Kill processes using the port(s)')
  .option('-f, --force', 'Force kill without confirmation')
  .option('-l, --list', 'List all listening ports')
  .option('-s, --suggest', 'Suggest free ports')
  .option('-r, --range <range>', 'Find free port in range (e.g., 3000-4000)')
  .parse(process.argv);

const opts = program.opts();
const portArg = program.args[0];

const COMMON_PORTS = {
  80: 'HTTP',
  443: 'HTTPS',
  3000: 'React/Node Dev',
  3001: 'React Alt',
  4000: 'GraphQL/Phoenix',
  5000: 'Flask/ASP.NET',
  5173: 'Vite',
  5432: 'PostgreSQL',
  6379: 'Redis',
  8000: 'Django/Python',
  8080: 'Alt HTTP/Tomcat',
  8888: 'Jupyter',
  27017: 'MongoDB',
};

function getProcessOnPort(port) {
  const platform = process.platform;
  
  try {
    if (platform === 'darwin' || platform === 'linux') {
      // macOS/Linux
      const result = execSync(`lsof -i :${port} -P -n 2>/dev/null || true`, { encoding: 'utf-8' });
      const lines = result.trim().split('\n').filter(Boolean);
      
      if (lines.length <= 1) return null;
      
      const processes = [];
      for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].split(/\s+/);
        if (parts.length >= 9) {
          processes.push({
            command: parts[0],
            pid: parts[1],
            user: parts[2],
            type: parts[4],
            node: parts[7],
            name: parts[8],
          });
        }
      }
      
      // Dedupe by PID
      const seen = new Set();
      return processes.filter(p => {
        if (seen.has(p.pid)) return false;
        seen.add(p.pid);
        return true;
      });
    } else if (platform === 'win32') {
      // Windows
      const result = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf-8' });
      const lines = result.trim().split('\n').filter(l => l.includes('LISTENING'));
      
      const processes = [];
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        const pid = parts[parts.length - 1];
        
        try {
          const taskInfo = execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`, { encoding: 'utf-8' });
          const taskParts = taskInfo.split(',');
          const command = taskParts[0]?.replace(/"/g, '') || 'Unknown';
          
          processes.push({ command, pid, user: '-', type: 'TCP', node: '-', name: `*:${port}` });
        } catch (e) {
          processes.push({ command: 'Unknown', pid, user: '-', type: 'TCP', node: '-', name: `*:${port}` });
        }
      }
      
      return processes;
    }
  } catch (err) {
    return null;
  }
  
  return null;
}

function killProcess(pid, force = false) {
  const platform = process.platform;
  
  try {
    if (platform === 'win32') {
      execSync(`taskkill /PID ${pid} ${force ? '/F' : ''}`, { stdio: 'ignore' });
    } else {
      execSync(`kill ${force ? '-9' : '-15'} ${pid}`, { stdio: 'ignore' });
    }
    return true;
  } catch (err) {
    return false;
  }
}

function getAllListeningPorts() {
  const platform = process.platform;
  
  try {
    if (platform === 'darwin' || platform === 'linux') {
      const result = execSync(`lsof -i -P -n 2>/dev/null | grep LISTEN || true`, { encoding: 'utf-8' });
      const lines = result.trim().split('\n').filter(Boolean);
      
      const ports = new Map();
      for (const line of lines) {
        const parts = line.split(/\s+/);
        if (parts.length >= 9) {
          const nameField = parts[8];
          const portMatch = nameField.match(/:(\d+)$/);
          if (portMatch) {
            const port = parseInt(portMatch[1], 10);
            if (!ports.has(port)) {
              ports.set(port, {
                port,
                command: parts[0],
                pid: parts[1],
                user: parts[2],
              });
            }
          }
        }
      }
      
      return [...ports.values()].sort((a, b) => a.port - b.port);
    } else if (platform === 'win32') {
      const result = execSync('netstat -ano | findstr LISTENING', { encoding: 'utf-8' });
      const lines = result.trim().split('\n');
      
      const ports = new Map();
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        const addressPart = parts[1];
        const portMatch = addressPart.match(/:(\d+)$/);
        
        if (portMatch) {
          const port = parseInt(portMatch[1], 10);
          if (!ports.has(port)) {
            const pid = parts[parts.length - 1];
            ports.set(port, { port, command: 'Unknown', pid, user: '-' });
          }
        }
      }
      
      return [...ports.values()].sort((a, b) => a.port - b.port);
    }
  } catch (err) {
    return [];
  }
  
  return [];
}

function findFreePorts(start = 3000, end = 4000, count = 5) {
  const usedPorts = new Set(getAllListeningPorts().map(p => p.port));
  const free = [];
  
  for (let port = start; port <= end && free.length < count; port++) {
    if (!usedPorts.has(port)) {
      free.push(port);
    }
  }
  
  return free;
}

function formatPortInfo(port, processes) {
  const portName = COMMON_PORTS[port] || '';
  console.log(chalk.bold(`\n🔍 Port ${chalk.cyan(port)}${portName ? ` (${portName})` : ''}\n`));
  
  if (!processes || processes.length === 0) {
    console.log(chalk.green('  ✅ Free - Nothing using this port'));
    return;
  }
  
  processes.forEach(p => {
    console.log(`  ${chalk.red('●')} ${chalk.bold(p.command)} (PID: ${chalk.yellow(p.pid)})`);
    console.log(`    User: ${p.user}`);
    console.log(`    Connection: ${p.name}`);
  });
}

async function main() {
  console.log(chalk.bold('\n🩺 Port Doctor\n'));
  
  // List all ports
  if (opts.list) {
    const ports = getAllListeningPorts();
    console.log(chalk.bold(`Found ${ports.length} listening ports:\n`));
    
    if (ports.length === 0) {
      console.log(chalk.green('No listening ports found.'));
      return;
    }
    
    // Group by common dev ports and others
    const devPorts = ports.filter(p => COMMON_PORTS[p.port]);
    const otherPorts = ports.filter(p => !COMMON_PORTS[p.port]);
    
    if (devPorts.length > 0) {
      console.log(chalk.bold.yellow('Common Dev Ports:'));
      devPorts.forEach(p => {
        console.log(`  ${chalk.cyan(p.port.toString().padEnd(6))} ${p.command.padEnd(15)} PID ${p.pid.padEnd(8)} ${chalk.gray(COMMON_PORTS[p.port] || '')}`);
      });
    }
    
    if (otherPorts.length > 0) {
      console.log(chalk.bold.yellow('\nOther Ports:'));
      otherPorts.slice(0, 20).forEach(p => {
        console.log(`  ${chalk.cyan(p.port.toString().padEnd(6))} ${p.command.padEnd(15)} PID ${p.pid}`);
      });
      if (otherPorts.length > 20) {
        console.log(chalk.gray(`  ... and ${otherPorts.length - 20} more`));
      }
    }
    
    return;
  }
  
  // Suggest free ports
  if (opts.suggest || opts.range) {
    let start = 3000, end = 4000;
    
    if (opts.range) {
      const [s, e] = opts.range.split('-').map(Number);
      if (s && e) {
        start = s;
        end = e;
      }
    }
    
    const free = findFreePorts(start, end);
    console.log(chalk.bold(`Available ports in range ${start}-${end}:\n`));
    free.forEach(p => {
      const portName = COMMON_PORTS[p];
      console.log(`  ${chalk.green('✓')} ${chalk.cyan(p)}${portName ? chalk.gray(` (${portName})`) : ''}`);
    });
    return;
  }
  
  // Check specific port(s)
  if (!portArg) {
    // Default: check common dev ports
    console.log(chalk.gray('Checking common development ports...\n'));
    const commonPorts = [3000, 3001, 4000, 5000, 5173, 8000, 8080];
    
    for (const port of commonPorts) {
      const processes = getProcessOnPort(port);
      const portName = COMMON_PORTS[port] || '';
      
      if (processes && processes.length > 0) {
        console.log(`  ${chalk.red('●')} ${chalk.cyan(port.toString().padEnd(6))} ${chalk.bold(processes[0].command)} (PID ${processes[0].pid}) ${chalk.gray(portName)}`);
      } else {
        console.log(`  ${chalk.green('○')} ${chalk.cyan(port.toString().padEnd(6))} ${chalk.green('Free')} ${chalk.gray(portName)}`);
      }
    }
    
    console.log(chalk.gray('\nTip: ai-port-doctor 3000 -k  # kill process on port 3000'));
    console.log(chalk.gray('     ai-port-doctor --list    # list all ports'));
    console.log(chalk.gray('     ai-port-doctor --suggest # find free ports'));
    return;
  }
  
  // Parse ports
  const ports = portArg.split(',').map(p => parseInt(p.trim(), 10)).filter(p => !isNaN(p));
  
  for (const port of ports) {
    const processes = getProcessOnPort(port);
    formatPortInfo(port, processes);
    
    // Kill if requested
    if (opts.kill && processes && processes.length > 0) {
      let shouldKill = opts.force;
      
      if (!shouldKill) {
        const answer = await inquirer.prompt([{
          type: 'confirm',
          name: 'kill',
          message: `Kill ${processes.length} process(es) on port ${port}?`,
          default: false,
        }]);
        shouldKill = answer.kill;
      }
      
      if (shouldKill) {
        for (const p of processes) {
          const success = killProcess(p.pid, opts.force);
          if (success) {
            console.log(chalk.green(`  ✓ Killed ${p.command} (PID ${p.pid})`));
          } else {
            console.log(chalk.red(`  ✗ Failed to kill ${p.command} (PID ${p.pid})`));
          }
        }
      }
    }
  }
  
  console.log('');
}

main().catch(err => {
  console.error(chalk.red('Error:'), err.message);
  process.exit(1);
});
