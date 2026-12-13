#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { localConn } from '@speckeel/core';
import { createMcpServer } from './index.ts';

await createMcpServer(localConn('agent')).connect(new StdioServerTransport());
