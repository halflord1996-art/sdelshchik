import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
const page=name=>fileURLToPath(new URL(name,import.meta.url));
export default defineConfig({build:{rolldownOptions:{input:{index:page('./index.html'),team:page('./team.html')}}}});
