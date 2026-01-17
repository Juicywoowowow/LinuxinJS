const path = require('path');
const HtmlWebpackPlugin = require('html-webpack-plugin');

module.exports = {
    entry: './init/main.js',
    output: {
        filename: 'kernel.js',
        path: path.resolve(__dirname, 'dist'),
        clean: true
    },
    devServer: {
        static: './dist',
        port: 7532,
        hot: true,
        open: true
    },
    module: {
        rules: [
            {
                test: /\.css$/,
                use: ['style-loader', 'css-loader']
            }
        ]
    },
    plugins: [
        new HtmlWebpackPlugin({
            template: './index.html',
            title: 'LinuxJS'
        })
    ],
    resolve: {
        alias: {
            '@include': path.resolve(__dirname, 'include'),
            '@lib': path.resolve(__dirname, 'lib'),
            '@mm': path.resolve(__dirname, 'mm'),
            '@kernel': path.resolve(__dirname, 'kernel'),
            '@block': path.resolve(__dirname, 'block'),
            '@drivers': path.resolve(__dirname, 'drivers'),
            '@fs': path.resolve(__dirname, 'fs'),
            '@arch': path.resolve(__dirname, 'arch')
        }
    },
    mode: 'development',
    devtool: 'source-map'
};
