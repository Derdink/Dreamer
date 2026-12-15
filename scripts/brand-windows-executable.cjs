const fs = require('node:fs/promises');
const path = require('node:path');
const ResEdit = require('resedit');
const PELibrary = require('pe-library');

module.exports = async function brandWindowsExecutable(context) {
  if (context.electronPlatformName !== 'win32') return;

  const root = context.packager.projectDir;
  const exePath = path.join(context.appOutDir, 'Dreamer.exe');
  const iconPath = path.join(root, 'assets', 'identity', 'dreamer.ico');
  const version = String(context.packager.appInfo.version || '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(version);
  if (!match) throw new Error(`Invalid Dreamer semantic version for Windows resources: ${version}`);

  const [major, minor, patch] = match.slice(1).map(Number);
  const [exeBytes, iconBytes] = await Promise.all([fs.readFile(exePath), fs.readFile(iconPath)]);
  const executable = PELibrary.NtExecutable.from(exeBytes);
  const resources = PELibrary.NtExecutableResource.from(executable);
  const iconFile = ResEdit.Data.IconFile.from(iconBytes);
  const iconGroups = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
  const groups = iconGroups.length ? iconGroups : [{ id: 1, lang: 1033 }];

  for (const group of groups) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      resources.entries,
      group.id,
      group.lang,
      iconFile.icons.map((item) => item.data)
    );
  }

  const versions = ResEdit.Resource.VersionInfo.fromEntries(resources.entries);
  const versionInfo = versions[0] || ResEdit.Resource.VersionInfo.createEmpty();
  versionInfo.setFileVersion(major, minor, patch, 0, 1033);
  versionInfo.setProductVersion(major, minor, patch, 0, 1033);
  const languages = versionInfo.getAllLanguagesForStringValues();
  const targets = languages.length ? languages : [{ lang: 1033, codepage: 1200 }];
  for (const language of targets) {
    // Do not ship Electron's vendor company/copyright strings as Dreamer's publisher.
    versionInfo.removeStringValue(language, 'CompanyName');
    versionInfo.removeStringValue(language, 'LegalCopyright');
    versionInfo.setStringValues(language, {
      ProductName: 'Dreamer',
      FileDescription: 'Dreamer',
      ProductVersion: version,
      FileVersion: version,
      InternalName: 'Dreamer',
      OriginalFilename: 'Dreamer.exe'
    });
  }
  versionInfo.outputToResourceEntries(resources.entries);
  resources.outputResource(executable);

  await fs.writeFile(exePath, Buffer.from(executable.generate()));
};
