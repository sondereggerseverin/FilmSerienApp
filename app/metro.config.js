// Standard-Metro-Konfiguration von Expo. Mit PREVIEW=1 (nur Web) werden PowerSync und Supabase
// durch lokale Attrappen ersetzt, damit die Oberfläche ohne Backend im Browser getestet werden kann.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

if (process.env.PREVIEW === '1') {
  const shims = {
    '@powersync/react-native': path.resolve(__dirname, 'preview/powersync.tsx'),
    '@supabase/supabase-js': path.resolve(__dirname, 'preview/supabase.ts'),
  };
  const upstream = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (platform === 'web' && shims[moduleName]) return { type: 'sourceFile', filePath: shims[moduleName] };
    return upstream ? upstream(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
  };
}

module.exports = config;
