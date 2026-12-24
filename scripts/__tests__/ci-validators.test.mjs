import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateMergedAndroidManifest } from '../validate-aab.mjs';
import { validateAndroidProjectConfig } from '../validate-android.mjs';

const validConfig = () => ({
  pkg: { version: '1.0.0' },
  appJson: {
    expo: {
      version: '1.0.0',
      scheme: 'sheepshead',
      android: {
        package: 'dev.otoole.sheepshead',
        blockedPermissions: [
          'android.permission.RECORD_AUDIO',
          'android.permission.FOREGROUND_SERVICE',
          'android.permission.READ_EXTERNAL_STORAGE',
          'android.permission.READ_MEDIA_AUDIO',
          'android.permission.POST_NOTIFICATIONS',
        ],
        intentFilters: [
          {
            autoVerify: true,
            data: [
              {
                scheme: 'https',
                host: 'your-service.example.run.app',
              },
            ],
          },
        ],
      },
      extra: {
        eas: { projectId: '00000000-0000-0000-0000-000000000000' },
      },
    },
  },
  easJson: {
    build: {
      production: {
        autoIncrement: true,
        android: { buildType: 'app-bundle' },
        env: {
          EXPO_PUBLIC_AUTH_API_URL: 'https://your-service.example.run.app',
        },
      },
      'e2e-test': {
        withoutCredentials: true,
        android: { buildType: 'apk' },
      },
    },
    submit: {
      production: {
        android: { track: 'internal' },
      },
    },
  },
  assetLinks: [
    {
      target: {
        namespace: 'android_app',
        package_name: 'dev.otoole.sheepshead',
        sha256_cert_fingerprints: [
          '00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00',
        ],
      },
    },
  ],
});

describe('validateAndroidProjectConfig', () => {
  it('passes for a valid consistent project config', () => {
    const res = validateAndroidProjectConfig(validConfig());
    assert.equal(res.ok, true);
    assert.deepEqual(res.errors, []);
  });

  it('catches version mismatches, wrong package, and missing e2e-test profile', () => {
    const cfg = validConfig();
    cfg.pkg.version = '1.0.1';
    cfg.appJson.expo.android.package = 'com.wrong.pkg';
    delete cfg.easJson.build['e2e-test'];

    const res = validateAndroidProjectConfig(cfg);
    assert.equal(res.ok, false);
    assert.equal(res.errors.length >= 3, true);
  });
});

describe('validateMergedAndroidManifest', () => {
  const sampleManifest = `
    <manifest package="dev.otoole.sheepshead" android:versionCode="4" android:versionName="1.0.0">
      <uses-permission android:name="android.permission.INTERNET" />
      <application>
        <activity android:name=".MainActivity">
          <intent-filter android:autoVerify="true">
            <data android:scheme="https" android:host="your-service.example.run.app" />
          </intent-filter>
          <intent-filter>
            <data android:scheme="sheepshead" />
          </intent-filter>
        </activity>
      </application>
    </manifest>
  `;

  it('passes when package, version, App Links, and blocked permissions match', () => {
    const res = validateMergedAndroidManifest(sampleManifest, {
      packageName: 'dev.otoole.sheepshead',
      versionName: '1.0.0',
      blockedPermissions: ['android.permission.RECORD_AUDIO'],
      appLinksHost: 'your-service.example.run.app',
      customScheme: 'sheepshead',
    });
    assert.equal(res.ok, true);
  });

  it('fails if a blocked permission leaks or version mismatches', () => {
    const badManifest = sampleManifest
      .replace('android:versionName="1.0.0"', 'android:versionName="0.9.0"')
      .replace(
        'android.permission.INTERNET',
        'android.permission.RECORD_AUDIO',
      );
    const res = validateMergedAndroidManifest(badManifest, {
      packageName: 'dev.otoole.sheepshead',
      versionName: '1.0.0',
      blockedPermissions: ['android.permission.RECORD_AUDIO'],
      appLinksHost: 'your-service.example.run.app',
      customScheme: 'sheepshead',
    });
    assert.equal(res.ok, false);
    assert.equal(res.errors.length >= 2, true);
  });
});
