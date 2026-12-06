FROM apify/actor-node-puppeteer-chrome:22-25.19.0

COPY --chown=myuser:myuser package*.json ./
RUN npm --quiet set progress=false \
    && npm install --omit=dev --omit=optional \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && echo "NPM version:" \
    && npm --version

# Start Puppeteer's own Chrome once, the way a run does (no executablePath, no CHROME_PATH). If the image's Chrome
# doesn't match the pinned puppeteer version, this fails the build instead of a buyer's run. (Idea from a DEV comment.)
RUN node --input-type=module -e "const { default: p } = await import('puppeteer'); const b = await p.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] }); console.log('Chrome starts:', await b.version()); await b.close();"

COPY --chown=myuser:myuser . ./

CMD npm start --silent
