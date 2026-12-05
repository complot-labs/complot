; Additions to the generated installer script (electron-builder includes this
; file from the build resources folder).
;
; Compile time only: the installer writes down, while it is being compiled,
; the names it will use on a person's computer (folders, shortcuts, registry
; keys, the executable), so `scripts/package-check.ts` can prove they never
; collide with another program, without ever running the installer. Nothing
; below runs on a person's computer: `!delfile` and `!appendfile` are
; instructions to the compiler.

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    !define /redef COMPLOT_IDENTITY "${PROJECT_DIR}\dist\installer-identity.txt"
    ; Made first so removing it never warns: the compiler treats warnings as errors.
    !appendfile "${COMPLOT_IDENTITY}" ""
    !delfile "${COMPLOT_IDENTITY}"
    !appendfile "${COMPLOT_IDENTITY}" "appId=${APP_ID}$\n"
    !appendfile "${COMPLOT_IDENTITY}" "productName=${PRODUCT_NAME}$\n"
    !appendfile "${COMPLOT_IDENTITY}" "executable=${APP_EXECUTABLE_FILENAME}$\n"
    !appendfile "${COMPLOT_IDENTITY}" "uninstaller=${UNINSTALL_FILENAME}$\n"
    !appendfile "${COMPLOT_IDENTITY}" "installFolder=$LOCALAPPDATA\Programs\${APP_FILENAME}$\n"
    !ifdef MENU_FILENAME
      !appendfile "${COMPLOT_IDENTITY}" "startMenuShortcut=$SMPROGRAMS\${MENU_FILENAME}\${SHORTCUT_NAME}.lnk$\n"
    !else
      !appendfile "${COMPLOT_IDENTITY}" "startMenuShortcut=$SMPROGRAMS\${SHORTCUT_NAME}.lnk$\n"
    !endif
    !ifdef DO_NOT_CREATE_DESKTOP_SHORTCUT
      !appendfile "${COMPLOT_IDENTITY}" "desktopShortcut=none$\n"
    !else
      !appendfile "${COMPLOT_IDENTITY}" "desktopShortcut=$DESKTOP\${SHORTCUT_NAME}.lnk$\n"
    !endif
    ; What the uninstaller falls back to when the registry does not name its shortcut.
    !appendfile "${COMPLOT_IDENTITY}" "fallbackShortcutName=${PRODUCT_FILENAME}$\n"
    !appendfile "${COMPLOT_IDENTITY}" "installRegistryKey=HKCU\${INSTALL_REGISTRY_KEY}$\n"
    !appendfile "${COMPLOT_IDENTITY}" "uninstallRegistryKey=HKCU\${UNINSTALL_REGISTRY_KEY}$\n"
    !appendfile "${COMPLOT_IDENTITY}" "uninstallDisplayName=${UNINSTALL_DISPLAY_NAME}$\n"
    !appendfile "${COMPLOT_IDENTITY}" "installerMutex=${APP_GUID}$\n"
    !appendfile "${COMPLOT_IDENTITY}" "installerCopy=$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}$\n"
    ; What the uninstaller removes when asked to delete the app's data (--delete-app-data).
    !appendfile "${COMPLOT_IDENTITY}" "deleteAppData=$APPDATA\${APP_FILENAME}$\n"
    !ifdef APP_PRODUCT_FILENAME
      !appendfile "${COMPLOT_IDENTITY}" "deleteAppData=$APPDATA\${APP_PRODUCT_FILENAME}$\n"
    !endif
    !ifdef APP_PACKAGE_NAME
      !appendfile "${COMPLOT_IDENTITY}" "deleteAppData=$APPDATA\${APP_PACKAGE_NAME}$\n"
    !endif
    !ifdef DELETE_APP_DATA_ON_UNINSTALL
      !appendfile "${COMPLOT_IDENTITY}" "deleteAppDataOnUninstall=yes$\n"
    !else
      !appendfile "${COMPLOT_IDENTITY}" "deleteAppDataOnUninstall=no$\n"
    !endif
    !undef COMPLOT_IDENTITY
  !endif
!macroend
