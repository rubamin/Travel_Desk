import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
//
// Port is pinned to 5175 because the backend builds every emailed link
// (vendor quotation, password reset, "View Request") from FRONTEND_URL
// in backend/.env, which uses 5175. Without this, Vite silently starts
// on 5173 (or the next free port) and those links fail with
// "localhost refused to connect".
//
// host: true also listens on this PC's LAN IP, so vendors / other
// employees on the network can open http://<this-PC-IP>:5175.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    host: true
  },
  preview: {
    port: 5175,
    strictPort: true,
    host: true
  }
});
