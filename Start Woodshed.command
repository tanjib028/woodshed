#!/bin/sh
# Double-click to start. Close this window to stop.
cd "$(dirname "$0")" || exit 1
(sleep 1; open "http://127.0.0.1:5173") &
npm start
