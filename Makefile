# Keyboard package: build/deploy/application.zip
build:
	./tools/build_deploy.sh

# Patched stock apps: build/<app>/application.zip
apps:
	python3 -I tools/build_apps.py

test:
	node tools/test_predict.mjs
	node tools/test_predict_rules.mjs
	node tools/test_emoji.mjs
	node tools/test_debounce_keys.mjs
	node tools/test_helpkey_config.mjs
	node tools/test_voice.mjs
	node tools/test_dial_debounce.mjs
	node tools/test_callscreen_fix.mjs
	node tools/test_tclkeys.mjs
	node tools/test_adb_screenshot.mjs
	tools/test_install.sh

.PHONY: build apps test
