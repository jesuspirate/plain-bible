#!/bin/bash
# Pictures of the app on Apple's own iPhone Duo simulator (Xcode 27.1 or
# later), so App Store pictures for the folding iPhone start from the real
# screen: its exact pixels, safe areas and fold. No phone and no Xcode on our
# own computers needed. Usage: bash ios/duo-pictures/take.sh <out-folder>
set -uo pipefail
out="$(mkdir -p "${1:-out}" && cd "${1:-out}" && pwd)"
DD="${RUNNER_TEMP:-/tmp}/quietbible-duo-dd"
BUNDLE=com.myquietbible.ios

# The newest Xcode 27 or later, whatever its folder is called.
xcode=$(for x in /Applications/Xcode*.app; do
  [[ "$x" == *[Bb]eta* ]] && continue
  v=$(defaults read "$x/Contents/Info" CFBundleShortVersionString 2>/dev/null) || continue
  b=$(defaults read "$x/Contents/version" ProductBuildVersion 2>/dev/null) || continue
  [[ "$b" =~ [a-z]$ ]] && continue
  echo "$v $x"; done | sort -V | awk '$1 >= 27 {x=$2} END {print x}')
for x in /Applications/Xcode*.app; do echo "$x: $(defaults read "$x/Contents/Info" CFBundleShortVersionString 2>/dev/null)"; done > "$out/xcodes.txt"
if [ -z "$xcode" ]; then echo "No Xcode 27 on this Mac:"; cat "$out/xcodes.txt"; exit 1; fi
sudo xcode-select -s "$xcode"
xcodebuild -version | tee "$out/about-simulator.txt"
{ echo; xcrun simctl list devicetypes; echo; xcrun simctl list runtimes; echo; xcrun simctl help; echo; xcrun simctl help io; } >> "$out/about-simulator.txt" 2>&1

type=$(xcrun simctl list devicetypes | grep -i 'duo' | head -1 | grep -oE 'com\.apple\.CoreSimulator\.SimDeviceType\.[A-Za-z0-9.-]+' || true)
runtime=$(xcrun simctl list runtimes available | grep -E '^iOS 2[7-9]' | tail -1 | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.[A-Za-z0-9-]+' || true)
echo "device type: ${type:-none}, runtime: ${runtime:-none}"
if [ -z "$runtime" ]; then
  echo "No iOS 27 simulator yet: downloading it."
  xcodebuild -downloadPlatform iOS
  runtime=$(xcrun simctl list runtimes available | grep -E '^iOS 2[7-9]' | tail -1 | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.[A-Za-z0-9-]+' || true)
fi
if [ -z "$type" ] || [ -z "$runtime" ]; then cat "$out/about-simulator.txt"; exit 1; fi
# The Duo can need its own runtime (like iOS-27-2-iPhone19-4): try them all,
# newest first, until one takes it.
udid=""
for r in $(xcrun simctl list runtimes available | grep -E '^iOS 2[7-9]' | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.[A-Za-z0-9-]+' | sort -r); do
  udid=$(xcrun simctl create "iPhone Duo pictures" "$type" "$r" 2>/dev/null) && { echo "runtime used: $r"; break; }
done
[ -n "$udid" ] || { echo "No runtime takes the iPhone Duo."; exit 1; }

set -e
xcodebuild -project ios/QuietBible.xcodeproj -scheme QuietBible -configuration Debug \
  -destination "id=$udid" -derivedDataPath "$DD" CODE_SIGNING_ALLOWED=NO -quiet build
APP=$(ls -d "$DD"/Build/Products/Debug-iphonesimulator/*.app | head -1)

xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b >/dev/null
SIMAPP="$(xcode-select -p)/Applications/Simulator.app"
open -a "$SIMAPP" --args -CurrentDeviceUDID "$udid" || echo "could not open $SIMAPP"
xcrun simctl status_bar "$udid" override --time 9:41 --dataNetwork wifi --wifiMode active --wifiBars 3 \
  --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100 || true
xcrun simctl install "$udid" "$APP"
xcrun simctl launch "$udid" "$BUNDLE"
# First start: the Bible downloads and the tour opens over the reader.
sleep 45
xcrun simctl io "$udid" enumerate > "$out/screens.txt" 2>&1 || true
shot() { # $1 name: one picture per screen (the Duo has two)
  xcrun simctl io "$udid" screenshot "$out/$1.png" 2>/dev/null || true
  for d in 1 2 3; do xcrun simctl io "$udid" screenshot --display="$d" "$out/$1-screen$d.png" 2>/dev/null || true; done
}
rotate() { osascript -e 'tell application id "com.apple.iphonesimulator" to activate' -e 'delay 1' \
  -e "tell application \"System Events\" to key code $1 using command down"; }
go() { xcrun simctl openurl "$udid" "$2"; sleep 8; shot "$1"; }
shot 00-first-start
sleep 5
osascript -e 'tell application id "com.apple.iphonesimulator" to activate' -e 'delay 1' \
  -e 'tell application "System Events" to key code 53' || echo "could not press Escape (Simulator not reachable)"
screencapture -x "$out/mac-screen-start.png" || true
# What the Simulator offers for the fold (menu names change between Xcodes).
menus() { osascript -e 'tell application "System Events" to tell process "Simulator" to get {name, name of every menu item} of every menu of menu bar 1' 2>&1; }
menus > "$out/simulator-menus.txt" || true
# Accept "Open in My Quiet Bible?" once, so links open the app.
osascript -e 'tell application "System Events" to tell process "Simulator" to set frontmost to true' -e 'delay 1' -e 'tell application "System Events" to key code 36' || true
unfold() { # clicks the first menu item that opens the phone like a book
  osascript <<'OSA' 2>&1
tell application "System Events" to tell process "Simulator"
  set frontmost to true
  repeat with m in menus of menu bar 1
    repeat with i in menu items of m
      try
        set n to name of i
        if n contains "Unfold" or n contains "Open Fully" or n contains "Flat" or n contains "Fully Open" then
          click i
          return "clicked " & n
        end if
      end try
      try
        repeat with j in menu items of menu 1 of i
          set n to name of j
          if n contains "Unfold" or n contains "Open Fully" or n contains "Flat" or n contains "Fully Open" or n is "Open" then
            click j
            return "clicked " & (name of i) & " > " & n
          end if
        end repeat
      end try
    end repeat
  end repeat
  return "no unfold item"
end tell
OSA
}
unfold | tee "$out/unfold.txt" || true
sleep 8
screencapture -x "$out/mac-screen-unfolded.png" || true
# Opened like a book: the inside screen on, the outside one off, held both
# ways. This is where iOS 27.1 can put the clock in a strip down the side.
xcrun simctl io "$udid" enumerate > "$out/screens-before-open.txt" 2>&1 || true
for d in 2 3; do xcrun simctl io "$udid" screenConfig --display="$d" power on 2>>"$out/open.txt" || true; done
xcrun simctl io "$udid" screenConfig --display=1 power off 2>>"$out/open.txt" || true
sleep 10
xcrun simctl io "$udid" enumerate > "$out/screens-open.txt" 2>&1 || true
go 08-open-a 'quietbible://read/KJV/Ps/23'
rotate 124 && sleep 8 && shot 09-open-b || true
rotate 124 && sleep 8 && shot 10-open-c || true
screencapture -x "$out/mac-screen-open-b.png" || true
go 11-open-john 'quietbible://read/KJV/John/3?v=16'
xcrun simctl io "$udid" recordVideo --display=3 --force "$out/12-open.mov" & rec=$!
sleep 4; rotate 123 || true; sleep 6; kill -INT $rec 2>/dev/null; wait $rec 2>/dev/null || true
# Escape closes the tour (Simulator passes the Mac keyboard on).
osascript -e 'tell application id "com.apple.iphonesimulator" to activate' -e 'delay 1' \
  -e 'tell application "System Events" to key code 53' || echo "could not press Escape"
sleep 3
go 01-reader-psalm-23 'quietbible://read/KJV/Ps/23'
go 02-reader-john-3 'quietbible://read/KJV/John/3?v=16'
go 03-pray 'quietbible://pray'
go 04-circles 'quietbible://circles'
go 05-reader-again 'quietbible://read/KJV/Ps/23'
# Turned sideways, when the Simulator lets System Events reach it.
rotate 123 && sleep 6 && shot 06-sideways || echo "could not rotate"
for f in "$out"/*.png; do echo "$(basename "$f"): $(sips -g pixelWidth -g pixelHeight "$f" | awk '/pixel/ {printf "%s ", $2}')"; done | tee "$out/sizes.txt"
