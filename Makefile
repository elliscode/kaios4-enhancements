# Keyboard package: build/deploy/application.zip
build:
	./tools/build_deploy.sh

# Patched Launcher and System app: build/{launcher,system}/application.zip
apps:
	python3 -I tools/build_apps.py

test:
	node tools/test_predict.mjs
	node tools/test_predict_rules.mjs
	node tools/test_emoji.mjs
	node tools/test_debounce_keys.mjs
	node tools/test_helpkey_config.mjs
	node tools/test_voice.mjs

.PHONY: build apps test
