# Build docker image from the build in ./dist directory.
# Use Dockerfile from ./docker directory to build the latest sources
# from the git repository.

# context should be "dist"

# Node 26 «Lithium» (LTS): официальный образ вместо deprecated mhart/alpine-node
FROM node:26-alpine
WORKDIR /svc/codenames
ADD . /svc/codenames/
ENTRYPOINT node ./server/main.js
EXPOSE 8095
