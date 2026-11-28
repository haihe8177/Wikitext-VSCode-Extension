'use strict';

/**
 * Local build helper.
 *
 * `yarn compile` and friends normally delegate to this file. It exists so the
 * YAML -> JSON conversion and the webpack build can also be started with a
 * single `node -r ./.pnp.cjs ./scripts/build.cjs ...` invocation, which is
 * useful in environments where a package manager cannot spawn shell scripts.
 */

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const root = path.resolve(__dirname, '..');
process.chdir(root);

const CONVERSIONS = [
    ['snippets/snippets.yaml', 'snippets/snippets.json'],
    ['syntaxes/wikitext.tmLanguage.yaml', 'syntaxes/wikitext.tmLanguage.json'],
    ['language-configuration.yaml', 'language-configuration.json'],
];

function convert() {
    for (const [source, destination] of CONVERSIONS) {
        const text = fs.readFileSync(path.join(root, source), 'utf8');
        const data = yaml.load(text);
        const json = JSON.stringify(data, null, '  ') + '\n';
        fs.mkdirSync(path.dirname(path.join(root, destination)), { recursive: true });
        fs.writeFileSync(path.join(root, destination), json, 'utf8');
        console.log(`Converted ${source} -> ${destination}`);
    }
}

function build(mode, watch) {
    const webpack = require('webpack');
    /** @type {import('webpack').Configuration[]} */
    const configurations = require(path.join(root, 'webpack.config.js'));
    const compiler = webpack(configurations.map((configuration) => ({ ...configuration, mode })));

    const reporter = (error, stats) => {
        if (error) {
            console.error(error);
            process.exitCode = 1;
            return;
        }
        if (!stats) {
            return;
        }
        const output = stats.toString({
            colors: false,
            all: false,
            errors: true,
            warnings: true,
            assets: true,
            timings: true,
        });
        if (output.trim()) {
            console.log(output);
        }
        if (stats.hasErrors()) {
            process.exitCode = 1;
            console.error('Build failed.');
        } else {
            console.log('Build completed.');
        }
    };

    if (watch) {
        compiler.watch({}, reporter);
        return;
    }
    compiler.run((error, stats) => {
        reporter(error, stats);
        compiler.close((closeError) => {
            if (closeError) {
                console.error(closeError);
                process.exitCode = 1;
            }
        });
    });
}

const argumentsList = process.argv.slice(2);
const modeArgument = argumentsList.find((argument) => argument === 'production' || argument === 'development');
const watch = argumentsList.includes('--watch');

if (argumentsList.includes('convert')) {
    convert();
} else {
    convert();
    build(modeArgument || 'development', watch);
}
